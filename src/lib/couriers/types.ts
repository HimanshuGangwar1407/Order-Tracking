import type { StatusMapping } from "./mapping";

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
  /**
   * Courier-specific fields that have no shared equivalent (e.g. Ekart's GST fields). Merged
   * over the courier's defaults from `couriers.settings` and validated by the adapter's own
   * zod schema, which names any required field that is still missing.
   */
  courierOptions?: Record<string, unknown>;
}

export interface CreateShipmentResult {
  awb: string;
  /** Expected delivery date (YYYY-MM-DD) if the courier returns one. */
  edd?: string | null;
  /** Label PDF URL returned at booking (e.g. Shipway's shipping_url); downloaded and stored. */
  labelUrl?: string | null;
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
  /**
   * Recipient details when the courier's tracking reports them (e.g. Shipway's consignee_name /
   * destination). Only used to fill blanks on shipments added from just a tracking ID.
   */
  consignee?: {
    name?: string | null;
    city?: string | null;
    phone?: string | null;
    address?: string | null;
    state?: string | null;
    postalCode?: string | null;
    /** The seller's order reference on the shipment (e.g. the Shopify order number). */
    orderRef?: string | null;
    invoiceValue?: number | null;
    codAmount?: number | null;
    paymentType?: "COD" | "PREPAID" | null;
  } | null;
  /** Proof-of-delivery details the tracking reports (e.g. Shipway's delivered_to). */
  pod?: { receiverName?: string | null } | null;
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
  codAmount?: number | null;
}

export interface RateBreakdown {
  freight?: number;
  cod?: number;
  fuel?: number;
  tax?: number;
  other?: number;
}

export interface RateQuote {
  service: string;
  amount: number;
  currency: string;
  estimatedDays?: number | null;
  /** Transit days range when the courier gives one (Ekart TAT min/max). */
  minDays?: number | null;
  maxDays?: number | null;
  breakdown?: RateBreakdown;
  /** Whether `amount` includes GST (null: the courier doesn't say). */
  includesTax?: boolean | null;
  chargedWeightKg?: number | null;
  zone?: string | null;
  /** What booking needs to pick this exact service, e.g. Shipway carrier_id or Ekart service. */
  bookingOptions?: Record<string, unknown>;
  notes?: string[];
  /** What a return (RTO) would cost on top, when the courier says (Shipway rto_charge, Ekart RTO freight). */
  rtoAmount?: number | null;
}

/** PIN serviceability for delivery (and pickup, where the courier says). */
export interface ServiceabilityResult {
  serviceable: boolean;
  cod?: boolean | null;
  pickup?: boolean | null;
  maxCodAmount?: number | null;
  city?: string | null;
  state?: string | null;
  message?: string | null;
}

/** One of our pickup locations (warehouses), as registered with couriers. */
export interface PickupAddressInput {
  name: string;
  companyName: string;
  contactName: string;
  phone: string;
  email?: string | null;
  address1: string;
  address2?: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  gstin?: string | null;
}

export interface PickupRequest {
  /** yyyy-mm-dd, India time. */
  date: string;
  /** HH:mm, India time. */
  time: string;
  /** HH:mm: when the pickup location closes (Shipway asks for it). */
  closeTime?: string;
  packageCount: number;
  /** How the pickup address is known to this courier (Delhivery name, Shipway warehouse id). */
  locationRef: string;
  returnLocationRef?: string;
  paymentType: "PREPAID" | "COD";
  awbs: string[];
  orderNos: string[];
  bookingOptions?: Record<string, unknown>;
}

export interface PickupResult {
  ref: string | null;
  message: string;
}

export interface ManifestResult {
  ref: string | null;
  message: string;
  /** A downloadable manifest, when the courier returns one. */
  url?: string | null;
}

export interface WebhookRequest {
  headers: Headers;
  rawBody: string;
  /**
   * Full request URL, for couriers that can't sign requests and are instead given a secret
   * token in the callback URL (e.g. Shipway: `/api/webhooks/shipway?token=<secret>`).
   */
  url?: string;
}

export interface WebhookTrackingUpdate {
  awb: string;
  /** The seller's order number when the webhook carries it (used when importing a new shipment). */
  orderNo?: string | null;
  events: CourierTrackingEvent[];
}

export interface AdapterCapabilities {
  createShipment: boolean;
  cancel: boolean;
  pod: boolean;
  label: boolean;
  rates: boolean;
  webhooks: boolean;
  serviceability?: boolean;
  pickup?: boolean;
  manifest?: boolean;
  /** Pickup addresses can be registered through the API. */
  warehouses?: boolean;
}

/**
 * Courier credentials come from environment variables named `<PREFIX>_<KEY>`, e.g.
 * `DELHIVERY_API_TOKEN`, `DELHIVERY_BASE_URL`, `DELHIVERY_WEBHOOK_SECRET` (see ./env.ts).
 * Couriers that log in instead of using a fixed token use CLIENT_ID / USERNAME / PASSWORD.
 */
export const COURIER_ENV_KEYS = ["API_TOKEN", "BASE_URL", "WEBHOOK_SECRET", "CLIENT_ID", "USERNAME", "PASSWORD"] as const;
export type CourierEnvKey = (typeof COURIER_ENV_KEYS)[number];

export interface CourierCredentials {
  apiToken?: string;
  baseUrl?: string;
  webhookSecret?: string;
  clientId?: string;
  username?: string;
  password?: string;
}

/** Credentials (from env) and per-courier settings (from `couriers.settings`) for an adapter. */
export interface AdapterConfig {
  credentials: CourierCredentials;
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
  checkServiceability?(postalCode: string, paymentType?: "PREPAID" | "COD"): Promise<ServiceabilityResult>;
  registerPickupAddress?(address: PickupAddressInput): Promise<{ ref: string; message: string }>;
  /** Pickup addresses already registered in the courier account (to link instead of creating). */
  listPickupAddresses?(): Promise<{ ref: string; name: string; postalCode: string; isDefault?: boolean }[]>;
  schedulePickup?(request: PickupRequest): Promise<PickupResult>;
  createManifest?(request: { awbs: string[]; orderNos: string[] }): Promise<ManifestResult>;

  verifyWebhook?(request: WebhookRequest): Promise<boolean>;
  parseWebhook?(request: WebhookRequest): Promise<WebhookTrackingUpdate[]>;

  testConnection(): Promise<{ ok: boolean; message: string }>;
}

export type AdapterFactory = (config: AdapterConfig) => CarrierAdapter;

/**
 * Everything the app needs to know about one courier integration. Each courier folder exports
 * one of these (via `defineCourier`) and `registered.ts` lists them.
 */
export interface CourierDefinition {
  /** Registry key; matches `couriers.adapter_key` in the database. Lowercase. */
  key: string;
  displayName: string;
  /** Upper-case env prefix, e.g. "DELHIVERY" → DELHIVERY_API_TOKEN. */
  envPrefix: string;
  /** Env variables the courier cannot work without, and ones it uses when present. */
  env: {
    required: readonly CourierEnvKey[];
    optional?: readonly CourierEnvKey[];
    /** Alternative credential sets: at least one set must be complete (e.g. USERNAME + PASSWORD, or API_TOKEN). */
    oneOf?: readonly (readonly CourierEnvKey[])[];
  };
  /** True for the mock courier: data is simulated, never sent to a real courier. */
  simulated?: boolean;
  /**
   * Scheduled polling limits. `concurrency` = max parallel tracking calls to this courier in one
   * poll run. Use the courier's documented rate limit; be conservative when none is documented.
   */
  polling?: { concurrency: number };
  mapping: StatusMapping;
  createAdapter: AdapterFactory;
}

export function defineCourier(definition: CourierDefinition): CourierDefinition {
  if (!/^[a-z0-9_]+$/.test(definition.key)) {
    throw new Error(`Courier key "${definition.key}" must be lowercase letters, digits or _`);
  }
  if (!/^[A-Z][A-Z0-9_]*$/.test(definition.envPrefix)) {
    throw new Error(`Courier env prefix "${definition.envPrefix}" must be UPPER_SNAKE_CASE`);
  }
  return definition;
}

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

/** The courier's required env variables are missing (or invalid), or it is disabled. */
export class CourierNotConfigured extends CourierError {
  constructor(courier: string, message: string) {
    super(message, courier, { retryable: false });
    this.name = "CourierNotConfigured";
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
