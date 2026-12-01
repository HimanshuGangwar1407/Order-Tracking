import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { courierFetch, readJson } from "../http";
import type { AdapterConfig, CarrierAdapter, CreateShipmentInput, CreateShipmentResult, CourierTrackingEvent, TrackingRequest, TrackingResult, WebhookRequest, WebhookTrackingUpdate } from "../types";
import { CourierError, CourierNotConfigured, defineCourier, NotImplementedByAdapter } from "../types";
import { parseIndiaTime } from "../time";
import { delhiveryStatusMap } from "./status-map";
import { cancelResponseSchema, createResponseSchema, errorBodySchema, pincodeResponseSchema, shipmentSchema, type DelhiveryShipment } from "./types";

/**
 * Delhivery (Express API). Sources: docs/couriers/delhivery/README.md.
 *
 * Env: DELHIVERY_API_TOKEN, DELHIVERY_BASE_URL (https://track.delhivery.com), optional
 * DELHIVERY_WEBHOOK_SECRET (the bearer token we ask Delhivery to send with push updates).
 */
export const delhiveryCourier = defineCourier({
  key: "delhivery",
  displayName: "Delhivery",
  envPrefix: "DELHIVERY",
  env: { required: ["API_TOKEN", "BASE_URL"], optional: ["WEBHOOK_SECRET"] },
  // Documented limit: 750 requests / 5 min / IP (2.5/s). Two parallel calls stay well under it.
  polling: { concurrency: 2 },
  mapping: delhiveryStatusMap,
  createAdapter: (config) => createDelhiveryAdapter(config),
});

export interface DelhiveryAdapterOptions {
  fetch?: typeof fetch;
}

/** Read-only pincode lookup used by Test connection (documented endpoint, verified live). */
const TEST_PINCODE = "110001";

export function createDelhiveryAdapter(config: AdapterConfig, options: DelhiveryAdapterOptions = {}): CarrierAdapter {
  const { apiToken, baseUrl, webhookSecret } = config.credentials;
  if (!apiToken || !baseUrl) {
    throw new CourierNotConfigured("delhivery", "Delhivery is not configured: DELHIVERY_API_TOKEN and DELHIVERY_BASE_URL are required");
  }
  const authHeader = { Authorization: `Token ${apiToken}` };

  return {
    code: "delhivery",
    displayName: "Delhivery",
    capabilities: {
      createShipment: true,
      cancel: true,
      // The packing-slip API returns data to design your own slip, not a printable label:
      // the app's own label (with the AWB barcode) is used.
      label: false,
      pod: false,
      rates: false,
      webhooks: true,
    },

    /**
     * GET /api/v1/packages/json/?waybill=<awb>. Reads the documented `Shipment.Status` (current
     * status). TODO(courier-docs): the scan-history layout isn't documented; the full Shipment
     * object is kept as raw payload so it can be added once seen on a real shipment.
     */
    async getTracking(request: TrackingRequest): Promise<TrackingResult> {
      const response = await courierFetch({
        courier: "delhivery",
        url: `${baseUrl}/api/v1/packages/json/?waybill=${encodeURIComponent(request.awb)}`,
        headers: authHeader,
        fetch: options.fetch,
      });
      const body = await readJson(response, z.unknown(), "delhivery", describeDelhiveryError);
      const error = errorBodySchema.safeParse(body);
      if (error.success && error.data.Success !== true) {
        throw new CourierError(`delhivery: ${error.data.Error}`, "delhivery", { retryable: false, status: 404 });
      }
      const shipments = findShipments(body);
      const shipment = shipments.find((s) => s.AWB === request.awb) ?? shipments[0];
      if (!shipment) {
        const keys = body && typeof body === "object" ? Object.keys(body).join(", ") : typeof body;
        throw new CourierError(`delhivery: unexpected tracking response (no Shipment; keys: ${keys})`, "delhivery", { retryable: false });
      }
      return { awb: request.awb, events: [shipmentToEvent(shipment)], edd: null, raw: body };
    },

    /**
     * POST /api/cmu/create.json with the documented body `format=json&data=<JSON>`.
     * couriers.settings.create_defaults must hold `pickup_location` (the warehouse name exactly
     * as registered with Delhivery) and may hold seller/GST/return fields from the docs.
     */
    async createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult> {
      const defaults = (config.settings.create_defaults ?? {}) as Record<string, unknown>;
      const payload = buildDelhiveryCreatePayload(input, defaults);
      const response = await courierFetch({
        courier: "delhivery",
        method: "POST",
        url: `${baseUrl}/api/cmu/create.json`,
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: `format=json&data=${JSON.stringify(payload)}`,
        retries: 0, // never retry a booking: it could create a duplicate
        fetch: options.fetch,
      });
      const body = await readJson(response, createResponseSchema, "delhivery", describeDelhiveryError);
      const pkg = body.packages[0];
      if (body.success === false || body.error === true || !pkg?.waybill) {
        const remarks = Array.isArray(pkg?.remarks) ? pkg.remarks.join("; ") : pkg?.remarks;
        throw new CourierError(`Delhivery create order failed: ${remarks || body.rmk || "no waybill returned"}`, "delhivery", { retryable: false });
      }
      return { awb: pkg.waybill, edd: null, raw: body };
    },

    /** POST /api/p/edit {"waybill", "cancellation": "true"} (allowed before delivery; docs). */
    async cancelShipment(awb: string): Promise<void> {
      const response = await courierFetch({
        courier: "delhivery",
        method: "POST",
        url: `${baseUrl}/api/p/edit`,
        headers: authHeader,
        body: { waybill: awb, cancellation: "true" },
        retries: 0,
        fetch: options.fetch,
      });
      const body = await readJson(response, cancelResponseSchema, "delhivery", describeDelhiveryError);
      if (!body.status) throw new CourierError(`Delhivery cancel failed: ${body.remark ?? "not cancelled"}`, "delhivery", { retryable: false });
    },
    async getProofOfDelivery(): Promise<null> {
      throw new NotImplementedByAdapter("delhivery", "proof of delivery");
    },
    async getLabel(): Promise<never> {
      throw new NotImplementedByAdapter("delhivery", "label");
    },

    /** Push updates carry the header we agree with Delhivery: `Authorization: Bearer <secret>`. */
    async verifyWebhook({ headers }: WebhookRequest): Promise<boolean> {
      const given = headers.get("authorization");
      if (!webhookSecret || !given) return false;
      const a = createHash("sha256").update(given).digest();
      const b = createHash("sha256").update(`Bearer ${webhookSecret}`).digest();
      return timingSafeEqual(a, b);
    },

    async parseWebhook({ rawBody }: WebhookRequest): Promise<WebhookTrackingUpdate[]> {
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch (cause) {
        throw new CourierError("Delhivery webhook: invalid JSON", "delhivery", { retryable: false, cause });
      }
      return findShipments(body).map((s) => ({ awb: s.AWB, orderNo: s.ReferenceNo !== null && s.ReferenceNo !== undefined ? String(s.ReferenceNo) : null, events: [shipmentToEvent(s)] }));
    },

    async testConnection() {
      try {
        const response = await courierFetch({
          courier: "delhivery",
          url: `${baseUrl}/c/api/pin-codes/json/?filter_codes=${TEST_PINCODE}`,
          headers: authHeader,
          fetch: options.fetch,
        });
        await readJson(response, pincodeResponseSchema, "delhivery", describeDelhiveryError);
        return { ok: true, message: "Delhivery accepted the API token and answered." };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

/** Shared create-shipment input → Delhivery's documented shipment keys (defaults merged in). */
export function buildDelhiveryCreatePayload(input: CreateShipmentInput, defaults: Record<string, unknown>) {
  const { pickup_location, ...shipmentDefaults } = defaults;
  if (!pickup_location || typeof pickup_location !== "string") {
    throw new CourierError(
      'Delhivery create order: set "pickup_location" (your warehouse name exactly as registered with Delhivery) in the Delhivery booking settings on the Couriers page',
      "delhivery",
      { retryable: false },
    );
  }
  const qty = input.items.reduce((n, i) => n + i.qty, 0);
  const shipment: Record<string, unknown> = {
    ...shipmentDefaults,
    name: input.shipTo.name,
    add: [input.shipTo.address1, input.shipTo.address2].filter(Boolean).join(", "),
    pin: input.shipTo.postalCode,
    city: input.shipTo.city,
    state: input.shipTo.state ?? undefined,
    country: input.shipTo.country === "IN" ? "India" : input.shipTo.country,
    phone: input.shipTo.phone ?? "",
    order: input.orderNo,
    payment_mode: input.paymentType === "COD" ? "COD" : "Prepaid",
    cod_amount: input.paymentType === "COD" ? (input.codAmount ?? 0) : 0,
    total_amount: input.declaredValue,
    products_desc: input.items.map((i) => (i.qty > 1 ? `${i.name} x${i.qty}` : i.name)).join(", "),
    quantity: String(qty || 1),
    weight: String(Math.max(1, Math.round(input.parcel.weightKg * 1000))), // grams
    shipment_length: input.parcel.lengthCm ?? undefined,
    shipment_width: input.parcel.widthCm ?? undefined,
    shipment_height: input.parcel.heightCm ?? undefined,
    seller_inv: input.invoiceNo ?? undefined,
    order_date: new Date().toISOString().slice(0, 19).replace("T", " "),
    ...(input.courierOptions ?? {}),
  };
  // The docs: the special characters & # % ; and backslash aren't accepted in the payload.
  for (const [k, v] of Object.entries(shipment)) {
    if (v === undefined) delete shipment[k];
    else if (typeof v === "string") shipment[k] = v.replace(/[&#%;\\]/g, " ");
  }
  return { shipments: [shipment], pickup_location: { name: pickup_location } };
}

function describeDelhiveryError(body: unknown): string | null {
  const parsed = errorBodySchema.safeParse(body);
  if (parsed.success) return parsed.data.Error;
  if (body && typeof body === "object" && "detail" in body) return String((body as { detail: unknown }).detail);
  return null;
}

/** Every documented `Shipment` object in a response (whatever wraps it), up to a few levels deep. */
export function findShipments(body: unknown, depth = 0): DelhiveryShipment[] {
  if (depth > 6 || body === null || typeof body !== "object") return [];
  if (Array.isArray(body)) return body.flatMap((item) => findShipments(item, depth + 1));
  const found: DelhiveryShipment[] = [];
  for (const [key, value] of Object.entries(body)) {
    if (key === "Shipment") {
      const parsed = shipmentSchema.safeParse(value);
      if (parsed.success) {
        found.push(parsed.data);
        continue;
      }
    }
    found.push(...findShipments(value, depth + 1));
  }
  return found;
}

export function shipmentToEvent(shipment: DelhiveryShipment): CourierTrackingEvent {
  const s = shipment.Status;
  return {
    rawStatus: s.Status,
    rawCode: s.StatusType ? `${s.StatusType}/${s.Status}` : null,
    description: [s.Instructions, shipment.NSLCode ? `NSL ${shipment.NSLCode}` : null].filter(Boolean).join(" · ") || null,
    location: s.StatusLocation || null,
    occurredAt: parseIndiaTime(s.StatusDateTime),
    raw: shipment,
  };
}

/** Delhivery timestamps carry no timezone (docs sample "2019-01-09T17:10:42.767"): read as IST. */
export { parseIndiaTime };
