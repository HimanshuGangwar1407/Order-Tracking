import { createHash, timingSafeEqual } from "node:crypto";
import { courierFetch, readJson } from "../http";
import { parseIndiaTime } from "../time";
import type { AdapterConfig, CarrierAdapter, CreateShipmentInput, CreateShipmentResult, CourierTrackingEvent, TrackingRequest, TrackingResult, WebhookRequest, WebhookTrackingUpdate } from "../types";
import { CourierError, CourierNotConfigured, defineCourier, NotImplementedByAdapter } from "../types";
import { isShipwayDelivered, SHIPWAY_STATUS_LABELS, shipwayStatusMap } from "./status-map";
import { cancelResponseSchema, pincodeResponseSchema, pushOrderResponseSchema, trackResponseSchema, webhookSchema, type ShipwayTrackItem, type ShipwayWebhook } from "./types";

/**
 * Shipway (shipping aggregator). Sources: docs/couriers/shipway/README.md.
 *
 * Env: SHIPWAY_API_TOKEN = the Basic-auth token, base64("<Shipway email>:<License Key>");
 * SHIPWAY_BASE_URL = https://app.shipway.com; optional SHIPWAY_WEBHOOK_SECRET = the `token`
 * query parameter in the callback URL registered in Shipway (Track → Tracking Webhooks).
 */
export const shipwayCourier = defineCourier({
  key: "shipway",
  displayName: "Shipway",
  envPrefix: "SHIPWAY",
  // Your Shipway login email + License Key (preferred), or a ready-made Basic token.
  env: { required: ["BASE_URL"], oneOf: [["USERNAME", "PASSWORD"], ["API_TOKEN"]], optional: ["WEBHOOK_SECRET"] },
  // No rate limit is documented: stay conservative.
  polling: { concurrency: 2 },
  mapping: shipwayStatusMap,
  createAdapter: (config) => createShipwayAdapter(config),
});

export interface ShipwayAdapterOptions {
  fetch?: typeof fetch;
}

/** Read-only pincode lookup used by Test connection (documented endpoint, verified live). */
const TEST_PINCODE = "110001";

export function createShipwayAdapter(config: AdapterConfig, options: ShipwayAdapterOptions = {}): CarrierAdapter {
  const { baseUrl, webhookSecret } = config.credentials;
  const apiToken = shipwayToken(config.credentials);
  if (!apiToken || !baseUrl) {
    throw new CourierNotConfigured("shipway", "Shipway is not configured: set SHIPWAY_USERNAME + SHIPWAY_PASSWORD (or SHIPWAY_API_TOKEN) and SHIPWAY_BASE_URL");
  }
  const authHeader = { Authorization: `Basic ${apiToken}` };

  return {
    code: "shipway",
    displayName: "Shipway",
    capabilities: {
      createShipment: true,
      cancel: true,
      // The label comes back as shipping_url when booking (stored then); there is no documented
      // "label by AWB" endpoint, so later downloads use the stored copy.
      label: false,
      pod: false,
      rates: false,
      webhooks: true,
    },

    /** GET /api/tracking?awb_numbers=<awb>&tracking_history=1 */
    async getTracking(request: TrackingRequest): Promise<TrackingResult> {
      const response = await courierFetch({
        courier: "shipway",
        url: `${baseUrl}/api/tracking?awb_numbers=${encodeURIComponent(request.awb)}&tracking_history=1`,
        headers: authHeader,
        fetch: options.fetch,
      });
      const items = await readJson(response, trackResponseSchema, "shipway", describeShipwayError);
      const item = items.find((i) => i.awb === request.awb) ?? items[0];
      if (!item) throw new CourierError("shipway: empty tracking response", "shipway", { retryable: false });
      if (!item.tracking_details) {
        throw new CourierError(`shipway: ${item.error || "no tracking details"}`, "shipway", { retryable: false, status: 404 });
      }
      const detail = item.tracking_details.shipment_details?.[0];
      return {
        awb: request.awb,
        events: shipwayTrackToEvents(item),
        edd: null,
        consignee: { name: detail?.consignee_name?.trim() || null, city: detail?.destination?.trim() || null },
        pod: isShipwayDelivered(item.tracking_details.shipment_status) && detail?.delivered_to?.trim() ? { receiverName: detail.delivered_to.trim() } : null,
        raw: items,
      };
    },

    /**
     * POST /api/v2orders ("Push order with label generation"). couriers.settings.create_defaults
     * must hold `warehouse_id` and `return_warehouse_id` (Shipway → Warehouses, or GET
     * /api/getwarehouses) and may hold `carrier_id` (else Shipway's recommended carrier).
     */
    async createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult> {
      const defaults = (config.settings.create_defaults ?? {}) as Record<string, unknown>;
      const payload = buildShipwayOrderPayload(input, defaults);
      const response = await courierFetch({
        courier: "shipway",
        method: "POST",
        url: `${baseUrl}/api/v2orders`,
        headers: authHeader,
        body: payload,
        retries: 0, // never retry a booking: it could create a duplicate
        fetch: options.fetch,
      });
      const body = await readJson(response, pushOrderResponseSchema, "shipway", describeShipwayError);
      const awb = body.awb_response?.AWB;
      if (!body.success || !awb) {
        throw new CourierError(`Shipway booking failed: ${body.awb_response?.message ?? body.message ?? "no AWB assigned"}`, "shipway", { retryable: false });
      }
      return { awb, edd: null, labelUrl: body.awb_response?.shipping_url ?? null, raw: body };
    },

    /** POST /api/Cancel/ {"awb_number": [awb]} (docs: carrier-side for some carriers only). */
    async cancelShipment(awb: string): Promise<void> {
      const response = await courierFetch({
        courier: "shipway",
        method: "POST",
        url: `${baseUrl}/api/Cancel/`,
        headers: authHeader,
        body: { awb_number: [awb] },
        retries: 0,
        fetch: options.fetch,
      });
      const body = await readJson(response, cancelResponseSchema, "shipway", describeShipwayError);
      if (!body.success || body.error) throw new CourierError(`Shipway cancel failed: ${body.message ?? "not cancelled"}`, "shipway", { retryable: false });
    },
    async getProofOfDelivery(): Promise<null> {
      throw new NotImplementedByAdapter("shipway", "proof of delivery");
    },
    async getLabel(): Promise<never> {
      throw new NotImplementedByAdapter("shipway", "label");
    },

    /**
     * Shipway's docs describe no request signing, so the callback URL registered in Shipway
     * carries our secret: https://<app>/api/webhooks/shipway?token=<SHIPWAY_WEBHOOK_SECRET>.
     */
    async verifyWebhook({ url }: WebhookRequest): Promise<boolean> {
      if (!webhookSecret || !url) return false;
      let given: string | null;
      try {
        given = new URL(url).searchParams.get("token");
      } catch {
        return false;
      }
      if (!given) return false;
      const a = createHash("sha256").update(given).digest();
      const b = createHash("sha256").update(webhookSecret).digest();
      return timingSafeEqual(a, b);
    },

    async parseWebhook({ rawBody }: WebhookRequest): Promise<WebhookTrackingUpdate[]> {
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch (cause) {
        throw new CourierError("Shipway webhook: invalid JSON", "shipway", { retryable: false, cause });
      }
      const list = Array.isArray(body) ? body : [body];
      return list.map((entry) => {
        const parsed = webhookSchema.safeParse(entry);
        if (!parsed.success) {
          throw new CourierError(`Shipway webhook: unexpected payload (${parsed.error.issues[0]?.message ?? "invalid"})`, "shipway", {
            retryable: false,
          });
        }
        return { awb: parsed.data.awbno, orderNo: parsed.data.order_id !== null && parsed.data.order_id !== undefined ? String(parsed.data.order_id) : null, events: shipwayWebhookToEvents(parsed.data) };
      });
    },

    async testConnection() {
      try {
        const response = await courierFetch({
          courier: "shipway",
          url: `${baseUrl}/api/pincodeserviceable?pincode=${TEST_PINCODE}`,
          headers: authHeader,
          fetch: options.fetch,
        });
        const body = await readJson(response, pincodeResponseSchema, "shipway", describeShipwayError);
        if (body.success === 0 || body.success === false || body.success === "0") {
          return { ok: false, message: `Shipway answered with an error: ${body.error || "unknown error"}` };
        }
        return { ok: true, message: "Shipway accepted the API token and answered." };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

/** Shared create-shipment input → Shipway's documented v2orders fields (defaults merged in). */
export function buildShipwayOrderPayload(input: CreateShipmentInput, defaults: Record<string, unknown>) {
  if (!defaults.warehouse_id || !defaults.return_warehouse_id) {
    throw new CourierError(
      'Shipway booking: set "warehouse_id" and "return_warehouse_id" (from Shipway → Warehouses) in the Shipway booking settings on the Couriers page',
      "shipway",
      { retryable: false },
    );
  }
  const [first, ...rest] = input.shipTo.name.trim().split(/\s+/);
  const country = input.shipTo.country === "IN" ? "India" : input.shipTo.country;
  const address = {
    address: input.shipTo.address1,
    address2: input.shipTo.address2 ?? "",
    city: input.shipTo.city,
    state: input.shipTo.state ?? "",
    country,
    firstname: first ?? "",
    lastname: rest.join(" "),
    phone: input.shipTo.phone ?? "",
    zipcode: input.shipTo.postalCode,
  };
  const prefixed = (p: string) => Object.fromEntries(Object.entries(address).map(([k, v]) => [`${p}_${k}`, v]));
  const payload: Record<string, unknown> = {
    ...defaults,
    order_id: input.orderNo,
    products: input.items.map((i) => ({ product: i.name, product_code: i.sku, product_quantity: String(i.qty), price: "0", discount: "0" })),
    payment_type: input.paymentType === "COD" ? "C" : "P",
    order_total: String(input.paymentType === "COD" ? (input.codAmount ?? input.declaredValue) : input.declaredValue),
    email: input.shipTo.email ?? undefined,
    ...prefixed("billing"),
    ...prefixed("shipping"),
    order_weight: String(Math.max(1, Math.round(input.parcel.weightKg * 1000))), // grams
    box_length: input.parcel.lengthCm ? String(Math.round(input.parcel.lengthCm)) : undefined,
    box_breadth: input.parcel.widthCm ? String(Math.round(input.parcel.widthCm)) : undefined,
    box_height: input.parcel.heightCm ? String(Math.round(input.parcel.heightCm)) : undefined,
    order_date: new Date().toISOString().slice(0, 19).replace("T", " "),
    invoice_number: input.invoiceNo ?? undefined,
    ...(input.courierOptions ?? {}),
  };
  for (const [k, v] of Object.entries(payload)) if (v === undefined) delete payload[k];
  return payload;
}

/**
 * SHA-256 of the sample Basic token printed in Shipway's public API documentation. It belongs to
 * a Shipway test account, never to a customer, so it is refused (only its hash is kept here).
 */
const PUBLIC_SAMPLE_TOKEN_SHA256 = "74d7a63ce4c46f7df41519821fef7d368aa9242e50e9a4602b38ca9e4ac9a10f";

/** Basic token: base64("<email>:<License Key>") from USERNAME + PASSWORD, else API_TOKEN. */
export function shipwayToken(c: { username?: string; password?: string; apiToken?: string }): string | null {
  const token = c.username && c.password ? Buffer.from(`${c.username}:${c.password}`).toString("base64") : (c.apiToken ?? null);
  if (token && createHash("sha256").update(token).digest("hex") === PUBLIC_SAMPLE_TOKEN_SHA256) {
    throw new CourierNotConfigured("shipway", "Shipway is set to the public sample token from Shipway's API docs (a Shipway test account, not yours). Set SHIPWAY_USERNAME (your Shipway login email) and SHIPWAY_PASSWORD (License Key from Shipway → Profile → Manage profile).");
  }
  return token;
}

function describeShipwayError(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  for (const key of ["error", "message"]) {
    if (typeof b[key] === "string" && b[key]) return b[key] as string;
  }
  return null;
}

/**
 * Tracking API item → events: one event per scan-history line (carrier free text, no code), plus
 * one event carrying Shipway's coded current status. That event is dated by the newest scan (or
 * the delivered/pickup date) so repeated polls produce the same event and dedupe; if Shipway
 * gives no date at all it is left out rather than invented.
 */
export function shipwayTrackToEvents(item: ShipwayTrackItem): CourierTrackingEvent[] {
  const d = item.tracking_details;
  if (!d) return [];
  const scans = [
    ...(d.shipment_track_activities ?? []).map((a) => ({ time: a.date, text: a.activity, location: a.location, remarks: null, raw: a })),
    ...(d.tracking_history ?? []).map((h) => ({ time: h.timestamp, text: h.status, location: h.location, remarks: h.remarks, raw: h })),
  ];
  const events: CourierTrackingEvent[] = scans.map((s) => ({
    rawStatus: s.text,
    rawCode: null,
    description: s.remarks || null,
    location: s.location || null,
    occurredAt: parseIndiaTime(s.time),
    raw: s.raw,
  }));

  const newest = newestEvent(events);
  const detail = d.shipment_details?.[0];
  const fallbackDate = isShipwayDelivered(d.shipment_status) ? detail?.delivered_date : detail?.pickup_date;
  const occurredAt = newest?.occurredAt ?? (fallbackDate ? parseIndiaTime(fallbackDate) : null);
  if (occurredAt) {
    events.push({
      rawStatus: shipwayStatusLabel(d.shipment_status, detail?.current_status),
      rawCode: d.shipment_status,
      description: statusDescription(d.reason_code, d.description, detail?.courier_name),
      location: newest?.location ?? null,
      occurredAt,
      raw: item,
    });
  }
  return events;
}

/** Webhook payload → events: every scan, plus the coded current status at `status_time`. */
export function shipwayWebhookToEvents(payload: ShipwayWebhook): CourierTrackingEvent[] {
  const rawScans = payload.api_input?.scans;
  const scans = rawScans ? (Array.isArray(rawScans) ? rawScans : Object.values(rawScans)) : [];
  const events: CourierTrackingEvent[] = scans.map((s) => ({
    rawStatus: s.status,
    rawCode: null,
    description: null,
    location: s.location || null,
    occurredAt: parseIndiaTime(s.time),
    raw: s,
  }));
  const newest = newestEvent(events);
  const time = payload.status_time ?? payload.scans_current_status_time;
  const occurredAt = time ? parseIndiaTime(time) : newest?.occurredAt;
  if (occurredAt) {
    const code = payload.current_status;
    events.push({
      rawStatus: SHIPWAY_STATUS_LABELS[code] ?? payload.api_input?.current_status_desc ?? payload.scans_current_status ?? code,
      rawCode: code,
      description: payload.scans_current_status ?? null,
      location: newest?.location ?? null,
      occurredAt,
      raw: payload,
    });
  }
  return events;
}

function newestEvent(events: CourierTrackingEvent[]): CourierTrackingEvent | undefined {
  let best: CourierTrackingEvent | undefined;
  for (const e of events) {
    const t = Date.parse(e.occurredAt);
    if (Number.isNaN(t)) continue;
    if (!best || t > Date.parse(best.occurredAt)) best = e;
  }
  return best;
}

function statusDescription(reasonCode: string | null | undefined, description: string | null | undefined, courier: string | null | undefined) {
  const reason = [reasonCode, description].filter(Boolean).join(": ");
  return [reason || null, courier ? `via ${courier}` : null].filter(Boolean).join(" · ") || null;
}

/** Readable label for a Shipway status: the documented label for a code, else the word form title-cased ("RTO IN TRANSIT" → "RTO In Transit"). */
export function shipwayStatusLabel(status: string, carrierStatus?: string | null): string {
  const s = status.trim();
  if (SHIPWAY_STATUS_LABELS[s.toUpperCase()]) return SHIPWAY_STATUS_LABELS[s.toUpperCase()]!;
  if (/\s/.test(s) || s.length > 5) {
    return s
      .toLowerCase()
      .split(/\s+/)
      .map((w) => (w === "rto" || w === "awb" ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(" ");
  }
  return carrierStatus?.trim() || s;
}
