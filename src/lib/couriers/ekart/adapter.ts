import { courierFetch, readJson } from "../http";
import type {
  AdapterConfig,
  CarrierAdapter,
  CourierTrackingEvent,
  CreateShipmentInput,
  CreateShipmentResult,
  ManifestResult,
  PickupAddressInput,
  ProofOfDeliveryFile,
  RateQuote,
  RateRequest,
  ServiceabilityResult,
  TrackingRequest,
  TrackingResult,
  WebhookTrackingUpdate,
} from "../types";
import { CourierError, CourierNotConfigured, defineCourier, NotImplementedByAdapter } from "../types";
import { getEkartAuthHeader, invalidateEkartToken, type EkartAuthConfig } from "./auth";
import { ekartStatusMap } from "./status-map";
import {
  cancelResponseSchema,
  createResponseSchema,
  createShipmentRequestSchema,
  addressAckSchema,
  describeEkartError,
  manifestResponseSchema,
  rateV3ResponseSchema,
  serviceabilityDetailSchema,
  serviceabilitySchema,
  trackResponseSchema,
  trackUpdatedWebhookSchema,
  type EkartRateRow,
  type EkartTrackDetail,
  type EkartTrackResponse,
} from "./types";

/**
 * Ekart Elite. API reference: docs/couriers/ekart/spec.yaml (v3.8.10).
 *
 * Env: EKART_CLIENT_ID, EKART_USERNAME, EKART_PASSWORD (an API user from the Ekart panel:
 * Settings → API Settings), EKART_BASE_URL (https://app.elite.ekartlogistics.in per the spec),
 * optional EKART_WEBHOOK_SECRET.
 *
 * `couriers.settings.create_defaults` may hold fixed `shipment` fields for create-shipment
 * (seller_name, seller_address, seller_gst_tin, category_of_goods, service, pickup_location…).
 */
export const ekartCourier = defineCourier({
  key: "ekart",
  displayName: "Ekart",
  envPrefix: "EKART",
  env: { required: ["CLIENT_ID", "USERNAME", "PASSWORD", "BASE_URL"], optional: ["WEBHOOK_SECRET"] },
  // The spec documents no rate limit: keep scheduled polling gentle. 429s are retried by http.ts.
  polling: { concurrency: 2 },
  mapping: ekartStatusMap,
  createAdapter: (config) => createEkartAdapter(config),
});

export interface EkartAdapterOptions {
  fetch?: typeof fetch;
  now?: () => number;
}

/** Pincode used by "Test connection" for a harmless read-only serviceability lookup. */
const TEST_PINCODE = "110001";
const IST = "Asia/Kolkata";

export function createEkartAdapter(config: AdapterConfig, options: EkartAdapterOptions = {}): CarrierAdapter {
  const { baseUrl, clientId, username, password } = config.credentials;
  if (!baseUrl || !clientId || !username || !password) {
    throw new CourierNotConfigured("ekart", "Ekart is not configured: EKART_CLIENT_ID, EKART_USERNAME, EKART_PASSWORD and EKART_BASE_URL are required");
  }
  const auth: EkartAuthConfig = { baseUrl, clientId, username, password, fetch: options.fetch, now: options.now };

  /** Call a protected endpoint; on 401 drop the cached token and try once more with a fresh one. */
  async function authed(request: Omit<Parameters<typeof courierFetch>[0], "courier" | "fetch">): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const authorization = await getEkartAuthHeader(auth);
      const response = await courierFetch({
        ...request,
        courier: "ekart",
        fetch: options.fetch,
        headers: { ...request.headers, Authorization: authorization },
      });
      if (response.status !== 401 || attempt > 0) return response;
      await response.body?.cancel().catch(() => undefined);
      invalidateEkartToken(auth);
    }
  }

  return {
    code: "ekart",
    displayName: "Ekart",
    capabilities: {
      createShipment: true,
      cancel: true,
      label: true,
      // TODO(courier-docs): the spec has no proof-of-delivery endpoint.
      pod: false,
      // POST /data/v3/serviceability: price breakdown and transit days (TAT).
      rates: true,
      serviceability: true,
      // No pickup-scheduling endpoint in the spec (only a preferred dispatch date for shipments
      // created with delayed_dispatch).
      pickup: false,
      manifest: true,
      warehouses: true,
      // TODO(courier-docs): webhooks exist, but the spec doesn't say how the HMAC is sent
      // (header name, algorithm, encoding), so they can't be verified yet. Polling covers it.
      webhooks: false,
    },

    /**
     * POST /data/v3/serviceability (Serviceability V3): forward charges (freight, fuel, COD, tax,
     * total) and TAT min/max days, per service type. Note: it also answers for PINs Ekart doesn't
     * serve (seen live), so serviceability comes from GET /api/v2/serviceability/{pincode}.
     * Verified live (read-only) 2026-12-01.
     */
    async getRates(input: RateRequest): Promise<RateQuote[]> {
      const cod = input.paymentType === "COD";
      const quotes: RateQuote[] = [];
      for (const serviceType of ["SURFACE", "EXPRESS"] as const) {
        const body = {
          pickupPincode: input.originPostalCode,
          dropPincode: input.destination.postalCode,
          length: String(Math.max(1, Math.ceil(input.parcel.lengthCm ?? 1))),
          width: String(Math.max(1, Math.ceil(input.parcel.widthCm ?? 1))),
          height: String(Math.max(1, Math.ceil(input.parcel.heightCm ?? 1))),
          weight: String(Math.max(1, Math.round(input.parcel.weightKg * 1000))), // grams
          paymentType: cod ? "COD" : "Prepaid",
          serviceType,
          invoiceAmount: String(input.declaredValue ?? input.codAmount ?? 0),
          ...(cod ? { codAmount: String(input.codAmount ?? 0) } : {}),
        };
        const response = await authed({ method: "POST", url: `${baseUrl}/data/v3/serviceability`, body });
        const rows = await readJson(response, rateV3ResponseSchema, "ekart", describeEkartError);
        quotes.push(...ekartRatesToQuotes(rows, serviceType));
      }
      // Some accounts answer both service types with the same price and TAT: show it once.
      return quotes.filter((q, i) => quotes.findIndex((o) => o.amount === q.amount && o.minDays === q.minDays && o.maxDays === q.maxDays) === i);
    },

    /** GET /api/v2/serviceability/{pincode} (Serviceability V2): COD, pickup, city and state. */
    async checkServiceability(postalCode: string, paymentType?: "PREPAID" | "COD"): Promise<ServiceabilityResult> {
      const response = await authed({ url: `${baseUrl}/api/v2/serviceability/${encodeURIComponent(postalCode)}` });
      const body = await readJson(response, serviceabilityDetailSchema, "ekart", describeEkartError);
      return ekartServiceability(body, paymentType);
    },

    /** POST /api/v2/address: registers a pickup / RTO address; booking then uses its alias. */
    async registerPickupAddress(a: PickupAddressInput) {
      const response = await authed({ method: "POST", url: `${baseUrl}/api/v2/address`, body: buildEkartAddress(a), retries: 0 });
      const body = await readJson(response, addressAckSchema, "ekart", describeEkartError);
      if (!body.status) throw new CourierError(`Ekart: ${body.remark ?? "address not registered"}`, "ekart", { retryable: false });
      return { ref: body.alias || a.name, message: body.remark ?? "Address registered" };
    },

    /** POST /data/v2/generate/manifest {"ids": [...]} (max 100): returns a download URL. */
    async createManifest({ awbs }: { awbs: string[]; orderNos: string[] }): Promise<ManifestResult> {
      if (awbs.length > 100) throw new CourierError("Ekart manifest: at most 100 shipments at a time", "ekart", { retryable: false });
      const response = await authed({ method: "POST", url: `${baseUrl}/data/v2/generate/manifest`, body: { ids: awbs }, retries: 0 });
      const body = await readJson(response, manifestResponseSchema, "ekart", describeEkartError);
      return { ref: String(body.manifestNumber), message: `Manifest ${body.manifestNumber}`, url: body.manifestDownloadUrl };
    },

    /** GET /api/v1/track/{id}: open API (no auth); accepts the Ekart tracking id or the WBN. */
    async getTracking(request: TrackingRequest): Promise<TrackingResult> {
      const response = await courierFetch({
        courier: "ekart",
        url: `${baseUrl}/api/v1/track/${encodeURIComponent(request.awb)}`,
        fetch: options.fetch,
      });
      const body = await readJson(response, trackResponseSchema, "ekart", describeEkartError);
      return { awb: request.awb, events: ekartTrackToEvents(body), edd: msToIstDate(body.edd), raw: body };
    },

    /** PUT /api/v1/package/create. Not retried: creating twice would make two shipments. */
    async createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult> {
      const defaults = (config.settings.create_defaults ?? {}) as Record<string, unknown>;
      const payload = buildCreatePayload(input, defaults);
      const valid = createShipmentRequestSchema.safeParse(payload);
      if (!valid.success) {
        const problems = valid.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
        throw new CourierError(`Ekart create shipment: ${problems}`, "ekart", { retryable: false });
      }
      const response = await authed({ method: "PUT", url: `${baseUrl}/api/v1/package/create`, body: valid.data });
      const body = await readJson(response, createResponseSchema, "ekart", describeEkartError);
      if (!body.status || !body.tracking_id) {
        throw new CourierError(`Ekart create shipment failed: ${body.remark ?? "no tracking id returned"}`, "ekart", { retryable: false });
      }
      return { awb: body.tracking_id, edd: null, raw: body };
    },

    /** DELETE /api/v1/package/cancel?tracking_id= */
    async cancelShipment(awb: string): Promise<void> {
      const response = await authed({
        method: "DELETE",
        url: `${baseUrl}/api/v1/package/cancel?tracking_id=${encodeURIComponent(awb)}`,
      });
      const body = await readJson(response, cancelResponseSchema, "ekart", describeEkartError);
      const ack = body.data.find((a) => !a.tracking_id || a.tracking_id === awb) ?? body.data[0];
      if (!ack?.status) {
        throw new CourierError(`Ekart cancel failed: ${ack?.remark ?? "no acknowledgement"}`, "ekart", { retryable: false });
      }
    },

    async getProofOfDelivery(): Promise<null> {
      throw new NotImplementedByAdapter("ekart", "proof of delivery");
    },

    /** POST /api/v1/package/label?json_only=false with { ids: [awb] } → PDF. */
    async getLabel(awb: string): Promise<ProofOfDeliveryFile> {
      const response = await authed({
        method: "POST",
        url: `${baseUrl}/api/v1/package/label?json_only=false`,
        body: { ids: [awb] },
        headers: { Accept: "application/pdf, application/octet-stream, application/json" },
        retries: 1, // read-only
      });
      const type = response.headers.get("content-type") ?? "";
      if (!response.ok || type.includes("json")) {
        const text = await response.text();
        let detail: string | null = null;
        try {
          detail = describeEkartError(JSON.parse(text));
        } catch {
          // not JSON
        }
        throw new CourierError(`Ekart label: HTTP ${response.status}: ${detail ?? text.slice(0, 200)}`, "ekart", {
          retryable: response.status >= 500,
          status: response.status,
        });
      }
      return { contentType: "application/pdf", data: new Uint8Array(await response.arrayBuffer()) };
    },

    async verifyWebhook(): Promise<boolean> {
      // TODO(courier-docs): the spec says the webhook body is HMAC'd with the registered secret
      // but not which header carries it, the algorithm or the encoding. Until Ekart confirms,
      // reject (events are still stored in webhook_events for inspection).
      return false;
    },

    /** `track_updated` webhook bodies. Other topics (shipment_created/recreated) carry no status. */
    async parseWebhook({ rawBody }): Promise<WebhookTrackingUpdate[]> {
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch (cause) {
        throw new CourierError("Ekart webhook: invalid JSON", "ekart", { retryable: false, cause });
      }
      const items = Array.isArray(body) ? body : [body];
      const updates: WebhookTrackingUpdate[] = [];
      for (const item of items) {
        const parsed = trackUpdatedWebhookSchema.safeParse(item);
        if (!parsed.success) continue;
        const u = parsed.data;
        updates.push({
          awb: u.id,
          events: [
            {
              rawStatus: u.status,
              rawCode: null,
              description: u.desc || null,
              location: u.location || null,
              occurredAt: new Date(u.ctime).toISOString(),
              raw: u,
            },
          ],
        });
      }
      return updates;
    },

    /** Logs in, then does a read-only serviceability lookup with the token. */
    async testConnection() {
      try {
        const response = await authed({ url: `${baseUrl}/api/v2/serviceability/${TEST_PINCODE}` });
        await readJson(response, serviceabilitySchema, "ekart", describeEkartError);
        return { ok: true, message: "Logged in to Ekart and the API answered." };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

/**
 * Ekart track response → our events. `track.details` holds every status update; when it's
 * missing, the top-level `track` (latest update) is the only event. NDR reasons go into the text.
 * Each event keeps its own raw object; the latest also carries the response summary
 * (edd, attempts, ndrActions…).
 */
export function ekartTrackToEvents(body: EkartTrackResponse): CourierTrackingEvent[] {
  const { details, ...latest } = body.track;
  const list: EkartTrackDetail[] = details && details.length > 0 ? details : [latest];
  const newest = Math.max(...list.map((d) => d.ctime));
  return list.map((d) => ({
    rawStatus: d.status,
    rawCode: null,
    description: [d.desc, d.ndrStatus ? `NDR: ${d.ndrStatus}` : null].filter(Boolean).join(" · ") || null,
    location: d.location || null,
    occurredAt: new Date(d.ctime).toISOString(),
    raw: d.ctime === newest ? { ...d, response: { _id: body._id, order_number: body.order_number, edd: body.edd, track: latest } } : d,
  }));
}

/** Ekart timestamps are ms since epoch; EDD is a calendar date in India. */
export function msToIstDate(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

/**
 * Map our shared create-shipment input onto Ekart's `shipment` schema. Precedence:
 * courier defaults (couriers.settings.create_defaults) < shared input < input.courierOptions.
 * Fields with no shared equivalent (GST amounts, invoice_date, seller details…) must come from
 * defaults or courierOptions; validation names any that are missing.
 */
export function buildCreatePayload(input: CreateShipmentInput, defaults: Record<string, unknown>): Record<string, unknown> {
  const quantity = input.items.reduce((n, i) => n + i.qty, 0);
  const phone = toIndianPhone(input.shipTo.phone);
  const mapped: Record<string, unknown> = {
    order_number: input.orderNo,
    invoice_number: input.invoiceNo ?? undefined,
    // TODO(courier-docs): the spec types invoice_date as a plain string without a format; ISO
    // yyyy-mm-dd (today) is sent unless create_defaults / courierOptions provide one.
    invoice_date: new Date().toISOString().slice(0, 10),
    consignee_name: input.shipTo.name,
    consignee_alternate_phone: phone !== null ? String(phone) : undefined,
    payment_mode: input.paymentType === "COD" ? "COD" : "Prepaid",
    cod_amount: input.paymentType === "COD" ? (input.codAmount ?? 0) : 0,
    total_amount: input.declaredValue,
    quantity: quantity > 0 ? quantity : undefined,
    products_desc: input.items.map((i) => (i.qty > 1 ? `${i.name} x${i.qty}` : i.name)).join(", ") || undefined,
    weight: Math.max(1, Math.round(input.parcel.weightKg * 1000)), // grams
    length: cm(input.parcel.lengthCm),
    width: cm(input.parcel.widthCm),
    height: cm(input.parcel.heightCm),
    drop_location: {
      name: input.shipTo.name,
      address: [input.shipTo.address1, input.shipTo.address2].filter(Boolean).join(", "),
      city: input.shipTo.city,
      state: input.shipTo.state ?? undefined,
      country: input.shipTo.country === "IN" ? "India" : input.shipTo.country,
      phone: phone ?? undefined,
      pin: Number(input.shipTo.postalCode),
    },
  };
  const payload: Record<string, unknown> = { ...defaults, ...stripUndefined(mapped), ...(input.courierOptions ?? {}) };
  if (payload.templateName) {
    delete payload.length;
    delete payload.width;
    delete payload.height;
  }
  if (typeof payload.total_amount === "number" && typeof payload.tax_value === "number" && payload.taxable_amount === undefined) {
    payload.taxable_amount = round2(payload.total_amount - payload.tax_value);
  }
  if (payload.commodity_value === undefined && typeof payload.taxable_amount === "number") {
    payload.commodity_value = String(payload.taxable_amount);
  }
  return payload;
}

function cm(value: number | null | undefined): number | undefined {
  return value ? Math.max(1, Math.round(value)) : undefined;
}

/** Ekart wants a 10-digit number; drop +91 / 0 prefixes and formatting. */
function toIndianPhone(value: string | null | undefined): number | null {
  const digits = (value ?? "").replace(/\D/g, "");
  const ten = digits.length > 10 ? digits.slice(-10) : digits;
  return ten.length === 10 ? Number(ten) : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function stripUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** v3 serviceability rows → quotes (pure: unit-tested with the live response shape). */
export function ekartRatesToQuotes(rows: EkartRateRow[], serviceType: "SURFACE" | "EXPRESS"): RateQuote[] {
  return rows
    .filter((r) => r.forwardDeliveredCharges?.totalForwardDeliveredEstimate !== undefined)
    .map((r) => {
      const c = r.forwardDeliveredCharges!;
      const label = serviceType === "EXPRESS" ? "Express" : "Surface";
      return {
        service: r.courierGroup ? `Ekart ${label} (${r.courierGroup})` : `Ekart ${label}`,
        amount: num(c.totalForwardDeliveredEstimate),
        currency: "INR",
        minDays: r.tat?.min ?? null,
        maxDays: r.tat?.max ?? null,
        estimatedDays: r.tat?.max ?? r.tat?.min ?? null,
        breakdown: { freight: num(c.forwardFreight), fuel: num(c.forwardFuelSurcharge), cod: num(c.codCharges), tax: num(c.deliveredTotalTax) },
        includesTax: true,
        bookingOptions: { service: serviceType },
        rtoAmount: r.rtoDeliveredCharges ? num(r.rtoDeliveredCharges.rtoFreight) + num(r.rtoDeliveredCharges.rtoFuelSurcharge) : null,
        notes: [],
      };
    });
}

/** v2 serviceability → result (pure). */
export function ekartServiceability(body: { status: boolean; remark?: string | null; details?: { cod?: boolean | null; max_cod_amount?: number | null; forward_pickup?: boolean | null; forward_drop?: boolean | null; city?: string | null; state?: string | null } | null }, paymentType?: "PREPAID" | "COD"): ServiceabilityResult {
  const d = body.details ?? {};
  const drop = body.status && d.forward_drop !== false;
  const ok = paymentType === "COD" ? drop && d.cod !== false : drop;
  return {
    serviceable: ok,
    cod: d.cod ?? null,
    pickup: d.forward_pickup ?? null,
    maxCodAmount: d.max_cod_amount ?? null,
    city: d.city ?? null,
    state: d.state ?? null,
    message: ok ? (body.remark ?? "Serviceable") : paymentType === "COD" && drop ? "No COD at this PIN" : (body.remark ?? "Not serviceable"),
  };
}

/** Our pickup address → Ekart "Add an Address" body (location schema). */
export function buildEkartAddress(a: PickupAddressInput): Record<string, unknown> {
  const digits = a.phone.replace(/\D/g, "").slice(-10);
  return {
    alias: a.name,
    phone: Number(digits),
    address_line1: a.address1,
    address_line2: a.address2 ?? null,
    pincode: Number(a.postalCode),
    city: a.city,
    state: a.state,
    country: "India",
  };
}
