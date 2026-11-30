import { createHash, timingSafeEqual } from "node:crypto";
import { courierFetch, readJson } from "../http";
import { parseIndiaTime } from "../time";
import type { AdapterConfig, CarrierAdapter, CourierTrackingEvent, TrackingRequest, TrackingResult, WebhookRequest, WebhookTrackingUpdate } from "../types";
import { CourierError, CourierNotConfigured, defineCourier, NotImplementedByAdapter } from "../types";
import { SHIPWAY_STATUS_LABELS, shipwayStatusMap } from "./status-map";
import { pincodeResponseSchema, trackResponseSchema, webhookSchema, type ShipwayTrackItem, type ShipwayWebhook } from "./types";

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
  env: { required: ["API_TOKEN", "BASE_URL"], optional: ["WEBHOOK_SECRET"] },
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
  const { apiToken, baseUrl, webhookSecret } = config.credentials;
  if (!apiToken || !baseUrl) {
    throw new CourierNotConfigured("shipway", "Shipway is not configured: SHIPWAY_API_TOKEN and SHIPWAY_BASE_URL are required");
  }
  const authHeader = { Authorization: `Basic ${apiToken}` };

  return {
    code: "shipway",
    displayName: "Shipway",
    capabilities: {
      // TODO(courier-docs): order push (v2orders), cancel and label are documented but not wired
      // up yet; they arrive with the create-shipment UI (Phase 3).
      createShipment: false,
      cancel: false,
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
        raw: items,
      };
    },

    async createShipment(): Promise<never> {
      throw new NotImplementedByAdapter("shipway", "create shipment");
    },
    async cancelShipment(): Promise<void> {
      throw new NotImplementedByAdapter("shipway", "cancel");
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
        return { awb: parsed.data.awbno, events: shipwayWebhookToEvents(parsed.data) };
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
  const fallbackDate = d.shipment_status === "DEL" ? detail?.delivered_date : detail?.pickup_date;
  const occurredAt = newest?.occurredAt ?? (fallbackDate ? parseIndiaTime(fallbackDate) : null);
  if (occurredAt) {
    events.push({
      rawStatus: SHIPWAY_STATUS_LABELS[d.shipment_status] ?? detail?.current_status ?? d.shipment_status,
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
