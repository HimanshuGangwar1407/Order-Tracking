import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { courierFetch, readJson } from "../http";
import type { AdapterConfig, CarrierAdapter, CourierTrackingEvent, TrackingRequest, TrackingResult, WebhookRequest, WebhookTrackingUpdate } from "../types";
import { CourierError, CourierNotConfigured, defineCourier, NotImplementedByAdapter } from "../types";
import { delhiveryStatusMap } from "./status-map";
import { errorBodySchema, pincodeResponseSchema, shipmentSchema, type DelhiveryShipment } from "./types";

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
      // TODO(courier-docs): order creation, cancel, label and POD APIs aren't wired up yet.
      createShipment: false,
      cancel: false,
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

    async createShipment(): Promise<never> {
      throw new NotImplementedByAdapter("delhivery", "create shipment");
    },
    async cancelShipment(): Promise<void> {
      throw new NotImplementedByAdapter("delhivery", "cancel");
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
      return findShipments(body).map((s) => ({ awb: s.AWB, events: [shipmentToEvent(s)] }));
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
export function parseIndiaTime(value: string): string {
  const iso = value.trim().replace(" ", "T");
  const withZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}+05:30`;
  const ms = Date.parse(withZone);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
}
