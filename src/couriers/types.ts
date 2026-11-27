/**
 * Carrier adapter contract and the normalised status model.
 * Every courier integration implements `CarrierAdapter`; the rest of the app only ever sees
 * `NormalizedStatus` (plus the raw courier status, which is always stored alongside).
 */

/** Keep in sync with the `shipment_status` enum (supabase/migrations/*_enums_and_extensions.sql). */
export const NORMALIZED_STATUSES = [
  "CREATED",
  "PICKUP_SCHEDULED",
  "PICKED_UP",
  "IN_TRANSIT",
  "AT_HUB",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "DELIVERY_FAILED",
  "ON_HOLD",
  "DELAYED",
  "RTO_INITIATED",
  "RTO_DELIVERED",
  "LOST",
  "DAMAGED",
  "CANCELLED",
] as const;

export type NormalizedStatus = (typeof NORMALIZED_STATUSES)[number];

/** Once reached, later non-final events don't move the shipment out of these. */
export const FINAL_STATUSES: ReadonlySet<NormalizedStatus> = new Set([
  "DELIVERED",
  "RTO_DELIVERED",
  "CANCELLED",
]);

export function isNormalizedStatus(value: unknown): value is NormalizedStatus {
  return typeof value === "string" && (NORMALIZED_STATUSES as readonly string[]).includes(value);
}

export interface Address {
  name: string;
  phone?: string | null;
  email?: string | null;
  address1: string;
  address2?: string | null;
  city: string;
  state?: string | null;
  postalCode: string;
  /** ISO 3166-1 alpha-2 */
  country: string;
}

export interface Parcel {
  weightKg: number;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
}

export interface CreateShipmentInput {
  orderNo: string;
  invoiceNo?: string | null;
  shipTo: Address;
  parcel: Parcel;
  declaredValue: number;
  currency: string;
  paymentType: "PREPAID" | "COD";
  codAmount?: number | null;
  items: { sku: string; name: string; qty: number }[];
}

export interface CreateShipmentResult {
  awb: string;
  /** Expected delivery date (YYYY-MM-DD) if the courier returns one. */
  edd?: string | null;
  raw: unknown;
}

/** A raw tracking event as reported by the courier, before normalisation. */
export interface CourierTrackingEvent {
  rawStatus: string;
  rawCode?: string | null;
  description?: string | null;
  location?: string | null;
  lat?: number | null;
  lng?: number | null;
  /** ISO 8601 */
  occurredAt: string;
  raw?: unknown;
}

export interface TrackingResult {
  awb: string;
  events: CourierTrackingEvent[];
  edd?: string | null;
  raw: unknown;
}

/**
 * What the app knows about a shipment when asking for tracking. Real adapters normally need
 * only `awb`; the mock adapter uses the rest to simulate a believable journey.
 */
export interface TrackingRequest {
  awb: string;
  dispatchedAt?: string | null;
  destination?: { city: string; country: string } | null;
}

export interface ProofOfDeliveryFile {
  contentType: string;
  data: Uint8Array;
}

export interface ProofOfDelivery {
  receiverName?: string | null;
  relation?: string | null;
  deliveredAt?: string | null;
  otpVerified?: boolean | null;
  signature?: ProofOfDeliveryFile | null;
  photo?: ProofOfDeliveryFile | null;
  raw: unknown;
}

export interface RateRequest {
  originPostalCode: string;
  originCountry: string;
  destination: { postalCode: string; country: string };
  parcel: Parcel;
  paymentType: "PREPAID" | "COD";
  declaredValue?: number;
}

export interface RateQuote {
  service: string;
  amount: number;
  currency: string;
  estimatedDays?: number | null;
}

export interface WebhookRequest {
  headers: Headers;
  rawBody: string;
}

export interface WebhookTrackingUpdate {
  awb: string;
  events: CourierTrackingEvent[];
}

export interface AdapterCapabilities {
  createShipment: boolean;
  cancel: boolean;
  pod: boolean;
  label: boolean;
  rates: boolean;
  webhooks: boolean;
}

/** Decrypted credentials and settings handed to an adapter instance. Shape is per courier. */
export interface AdapterConfig {
  credentials: Record<string, string>;
  settings: Record<string, unknown>;
}

export interface CarrierAdapter {
  readonly code: string;
  readonly displayName: string;
  readonly capabilities: AdapterCapabilities;

  createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult>;
  getTracking(request: TrackingRequest): Promise<TrackingResult>;
  cancelShipment(awb: string): Promise<void>;
  getProofOfDelivery(awb: string): Promise<ProofOfDelivery | null>;
  getLabel(awb: string): Promise<ProofOfDeliveryFile>;
  getRates?(input: RateRequest): Promise<RateQuote[]>;

  verifyWebhook?(request: WebhookRequest): Promise<boolean>;
  parseWebhook?(request: WebhookRequest): Promise<WebhookTrackingUpdate[]>;

  testConnection(): Promise<{ ok: boolean; message: string }>;
}

export type AdapterFactory = (config: AdapterConfig) => CarrierAdapter;

// ------------------------------------------------------------------ errors

export class CourierError extends Error {
  constructor(
    message: string,
    readonly courier: string,
    readonly options: { retryable: boolean; status?: number; cause?: unknown } = {
      retryable: false,
    },
  ) {
    super(message, { cause: options.cause });
    this.name = "CourierError";
  }
}

/** Thrown by stub adapters for operations whose API details are not yet confirmed. */
export class NotImplementedByAdapter extends CourierError {
  constructor(courier: string, operation: string) {
    super(`${courier}: ${operation} is not implemented yet (needs API docs/keys)`, courier, {
      retryable: false,
    });
    this.name = "NotImplementedByAdapter";
  }
}
