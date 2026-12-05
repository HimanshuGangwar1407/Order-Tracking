import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { courierFetch, readJson } from "../http";
import type { AdapterConfig, CarrierAdapter, CreateShipmentInput, CreateShipmentResult, CourierTrackingEvent, PickupAddressInput, PickupRequest, PickupResult, RateQuote, RateRequest, ServiceabilityResult, TrackingRequest, TrackingResult, WebhookRequest, WebhookTrackingUpdate } from "../types";
import { CourierError, CourierNotConfigured, defineCourier, NotImplementedByAdapter } from "../types";
import { parseIndiaTime } from "../time";
import { delhiveryStatusMap } from "./status-map";
import { cancelResponseSchema, chargesResponseSchema, createResponseSchema, errorBodySchema, pickupResponseSchema, pincodeDetailSchema, pincodeResponseSchema, shipmentSchema, warehouseResponseSchema, type DelhiveryCharges, type DelhiveryShipment } from "./types";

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
      rates: true,
      webhooks: true,
      serviceability: true,
      pickup: true,
      // Order creation is the manifestation ("Package Order Creation/Manifestation API"): no
      // separate manifest step.
      manifest: false,
      warehouses: true,
    },

    /**
     * GET /api/kinko/v1/invoice/charges/.json (docs "Invoice - Shipping Charge API"): md=S
     * (surface), cgm = chargeable weight in grams, o_pin, d_pin, ss=Delivered. Delhivery calls it
     * an approximation; the documented parameters have no payment type, so COD charges aren't in
     * it, and no delivery time. Only Surface is quoted: the order-creation docs have no field to
     * book Express. Verified live (read-only) 2026-12-01.
     */
    async getRates(input: RateRequest): Promise<RateQuote[]> {
      const grams = Math.max(1, Math.round(chargeableKg(input.parcel) * 1000));
      const q = new URLSearchParams({ md: "S", cgm: String(grams), o_pin: input.originPostalCode, d_pin: input.destination.postalCode, ss: "Delivered" });
      const response = await courierFetch({ courier: "delhivery", url: `${baseUrl}/api/kinko/v1/invoice/charges/.json?${q}`, headers: authHeader, fetch: options.fetch });
      const body = await readJson(response, chargesResponseSchema, "delhivery", describeDelhiveryError);
      return body.map((c) => delhiveryChargesToQuote(c, input.paymentType));
    },

    /** GET /c/api/pin-codes/json/?filter_codes=<pin> (docs "Pin-code Serviceability API"). */
    async checkServiceability(postalCode: string, paymentType?: "PREPAID" | "COD"): Promise<ServiceabilityResult> {
      const response = await courierFetch({ courier: "delhivery", url: `${baseUrl}/c/api/pin-codes/json/?${new URLSearchParams({ filter_codes: postalCode })}`, headers: authHeader, fetch: options.fetch });
      const body = await readJson(response, pincodeResponseSchema, "delhivery", describeDelhiveryError);
      return delhiveryServiceability(body.delivery_codes, paymentType);
    },

    /**
     * POST /api/backend/clientwarehouse/create/ (docs "Client Warehouse Creation API"). Delhivery
     * refers to a warehouse by its name, so the name is the reference used when booking.
     */
    async registerPickupAddress(a: PickupAddressInput) {
      const response = await courierFetch({ courier: "delhivery", method: "POST", url: `${baseUrl}/api/backend/clientwarehouse/create/`, headers: authHeader, body: buildDelhiveryWarehouse(a), retries: 0, fetch: options.fetch });
      const body = await readJson(response, warehouseResponseSchema, "delhivery", describeDelhiveryError);
      if (body.success === false || body.error) throw new CourierError(`Delhivery: ${String(body.error ?? "warehouse not created")}`, "delhivery", { retryable: false });
      return { ref: a.name, message: typeof body.data?.message === "string" ? body.data.message : "Warehouse created" };
    },

    /** POST /fm/request/new/ (docs "Pickup Request Creation API"); 201 returns pickup_id. */
    async schedulePickup(req: PickupRequest): Promise<PickupResult> {
      const payload = { pickup_time: req.time.length === 5 ? `${req.time}:00` : req.time, pickup_date: req.date, pickup_location: req.locationRef, expected_package_count: req.packageCount };
      const response = await courierFetch({ courier: "delhivery", method: "POST", url: `${baseUrl}/fm/request/new/`, headers: authHeader, body: payload, retries: 0, fetch: options.fetch });
      const body = await readJson(response, pickupResponseSchema, "delhivery", describeDelhiveryError);
      if (!body.pickup_id) throw new CourierError(`Delhivery pickup: ${body.error ?? body.pickup_location ?? "not created"}`, "delhivery", { retryable: false });
      return { ref: String(body.pickup_id), message: `Pickup ${body.pickup_id} on ${body.pickup_date ?? req.date} at ${body.pickup_time ?? req.time}${body.incoming_center_name ? ` (${body.incoming_center_name})` : ""}` };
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
      return { awb: request.awb, events: [shipmentToEvent(shipment)], edd: null, consignee: delhiveryConsignee(shipment), raw: body };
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
  // The pickup address (courierOptions.pickup_location) or the courier's booking settings.
  const { pickup_location: optionLocation, ...options } = input.courierOptions ?? {};
  input = { ...input, courierOptions: options };
  const { pickup_location: defaultLocation, ...shipmentDefaults } = defaults;
  const pickup_location = optionLocation ?? defaultLocation;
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

/** Delhivery bills the higher of dead and volumetric weight (divisor 5000, seen in the live charge response). */
function chargeableKg(p: { weightKg: number; lengthCm?: number | null; widthCm?: number | null; heightCm?: number | null }): number {
  const vol = p.lengthCm && p.widthCm && p.heightCm ? (p.lengthCm * p.widthCm * p.heightCm) / 5000 : 0;
  return Math.max(p.weightKg, vol);
}

/** One charge row → quote (pure: unit-tested with the live response shape). */
export function delhiveryChargesToQuote(c: DelhiveryCharges, paymentType: "PREPAID" | "COD"): RateQuote {
  const tax = Object.values(c.tax_data ?? {}).reduce((n: number, v) => n + (Number(v) || 0), 0);
  const freight = c.charge_DL ?? 0;
  const cod = c.charge_COD ?? 0;
  const fuel = (c.charge_FS ?? 0) + (c.charge_FSC ?? 0);
  const total = c.total_amount;
  const other = Math.round((total - tax - freight - cod - fuel) * 100) / 100;
  return {
    service: "Delhivery Surface",
    amount: total,
    currency: "INR",
    breakdown: { freight, ...(cod ? { cod } : {}), ...(fuel ? { fuel } : {}), tax: Math.round(tax * 100) / 100, ...(other > 0 ? { other } : {}) },
    includesTax: true,
    chargedWeightKg: c.charged_weight ? c.charged_weight / 1000 : null,
    zone: c.zone ?? null,
    bookingOptions: {},
    notes: ["Approximate (Delhivery's own wording)", ...(paymentType === "COD" ? ["COD charge not included: Delhivery's rate API has no COD input"] : [])],
  };
}

/** pin-codes response → serviceability (pure). Empty list = not serviceable. */
export function delhiveryServiceability(codes: unknown[], paymentType?: "PREPAID" | "COD"): ServiceabilityResult {
  const parsed = codes.map((c) => pincodeDetailSchema.safeParse((c as { postal_code?: unknown })?.postal_code)).find((r) => r.success)?.data;
  if (!parsed) return { serviceable: false, message: "PIN not serviced by Delhivery" };
  const prepaid = parsed.pre_paid === "Y";
  const cod = parsed.cod === "Y";
  const ok = paymentType === "COD" ? cod : prepaid || cod;
  return {
    serviceable: ok,
    cod,
    pickup: parsed.pickup === "Y",
    city: parsed.district ?? null,
    state: parsed.state_code ?? null,
    message: ok ? (parsed.is_oda === "Y" ? "Serviceable (out of delivery area: may take longer)" : "Serviceable") : paymentType === "COD" && prepaid ? "Prepaid only: no COD at this PIN" : parsed.remarks || "Not serviceable",
  };
}

/** Our pickup address → Delhivery warehouse body (the documented, required fields only). */
export function buildDelhiveryWarehouse(a: PickupAddressInput): Record<string, unknown> {
  const address = [a.address1, a.address2].filter(Boolean).join(", ");
  const country = a.country === "IN" ? "India" : a.country;
  return {
    name: a.name,
    registered_name: a.name,
    phone: a.phone.replace(/\D/g, "").slice(-10),
    email: a.email ?? "",
    address,
    city: a.city,
    pin: a.postalCode,
    country,
    return_address: address,
    return_pin: a.postalCode,
    return_city: a.city,
    return_state: a.state,
    return_country: country,
  };
}

/**
 * Consignee and order details from a tracking `Shipment`. Not in the docs we have; these fields are
 * observed in live packages/json responses (2026-12-04): Consignee { Name, Address1..3, City, State,
 * PinCode, Telephone1 }, InvoiceAmount, CODAmount, OrderType ("COD" / "Pre-paid"), ReferenceNo.
 * Read loosely: anything missing stays null. Pure: unit-tested.
 */
export function delhiveryConsignee(shipment: Record<string, unknown>): NonNullable<TrackingResult["consignee"]> {
  const c = (shipment.Consignee && typeof shipment.Consignee === "object" ? shipment.Consignee : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() || null : null);
  const n = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const address = [c.Address1, c.Address2, c.Address3].map(s).filter(Boolean).join(", ") || null;
  const type = s(shipment.OrderType)?.toUpperCase() ?? "";
  return {
    name: s(c.Name),
    city: s(c.City),
    phone: s(c.Telephone1) ?? s(c.Telephone2),
    address,
    state: s(c.State),
    postalCode: s(c.PinCode),
    orderRef: s(shipment.ReferenceNo),
    invoiceValue: n(shipment.InvoiceAmount),
    codAmount: n(shipment.CODAmount),
    paymentType: type === "COD" ? "COD" : type.startsWith("PRE") ? "PREPAID" : null,
  };
}
