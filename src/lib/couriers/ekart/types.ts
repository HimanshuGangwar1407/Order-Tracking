import { z } from "zod";

/**
 * Zod schemas for the Ekart Elite API, written from docs/couriers/ekart/spec.yaml (v3.8.10).
 * Responses use loose objects so extra fields Ekart adds are kept (and stored in raw payloads).
 * Status fields are plain strings, not enums: an unknown status must be stored and flagged,
 * not rejected.
 */

// ---------------------------------------------------------------- auth
/** POST /integrations/v2/auth/token/{client_id}. The spec says scope is "core:all"; live it can be "". */
export const tokenResponseSchema = z.looseObject({
  access_token: z.string().min(1),
  token_type: z.string().min(1),
  expires_in: z.number().positive(),
  scope: z.string().nullish(),
});
export type EkartTokenResponse = z.infer<typeof tokenResponseSchema>;

/** `error` schema in the spec, used by every endpoint's default response. */
export const errorSchema = z.looseObject({
  statusCode: z.number().nullish(),
  code: z.string().nullish(),
  message: z.string().nullish(),
  description: z.string().nullish(),
  severity: z.string().nullish(),
});

export function describeEkartError(body: unknown): string | null {
  const parsed = errorSchema.safeParse(body);
  if (!parsed.success) return null;
  const { message, description } = parsed.data;
  return [message, description].filter(Boolean).join(": ") || null;
}

// ---------------------------------------------------------------- tracking (GET /api/v1/track/{id})
export const trackDetailSchema = z.looseObject({
  status: z.string().min(1),
  /** Milliseconds since epoch. */
  ctime: z.number(),
  desc: z.string().nullish(),
  location: z.string().nullish(),
  ndrStatus: z.string().nullish(),
});
export type EkartTrackDetail = z.infer<typeof trackDetailSchema>;

export const trackResponseSchema = z.looseObject({
  _id: z.string(),
  track: z.looseObject({
    status: z.string().min(1),
    ctime: z.number(),
    pickupTime: z.number().nullish(),
    desc: z.string().nullish(),
    location: z.string().nullish(),
    ndrStatus: z.string().nullish(),
    attempts: z.number().nullish(),
    ndrActions: z.array(z.string()).nullish(),
    details: z.array(trackDetailSchema).nullish(),
  }),
  /** Estimated delivery, ms since epoch (only for picked-up shipments). */
  edd: z.number().nullish(),
  order_number: z.string().nullish(),
});
export type EkartTrackResponse = z.infer<typeof trackResponseSchema>;

// ---------------------------------------------------------------- shipments
/** `acknowledgement` */
export const acknowledgementSchema = z.looseObject({
  status: z.boolean(),
  remark: z.string().nullish(),
  tracking_id: z.string().nullish(),
});

/** `acknowledgement_create` (PUT /api/v1/package/create) */
export const createResponseSchema = acknowledgementSchema.extend({
  vendor: z.string().nullish(),
  barcodes: z.looseObject({ wbn: z.string().nullish(), order: z.string().nullish(), cod: z.string().nullish() }).nullish(),
});

/** `dispatch_date_response` (DELETE /api/v1/package/cancel) */
export const cancelResponseSchema = z.looseObject({ data: z.array(acknowledgementSchema) });

/** `AcknowledgementServiceability` (GET /api/v2/serviceability/{pincode}) */
export const serviceabilitySchema = z.looseObject({
  status: z.boolean(),
  pincode: z.number(),
  remark: z.string().nullish(),
});

/** `locationV1` */
export const locationSchema = z.looseObject({
  location_type: z.enum(["Office", "Home"]).optional(),
  address: z.string().min(1),
  city: z.string().nullish(),
  state: z.string().optional(),
  country: z.string().min(1),
  name: z.string().min(1),
  phone: z.number().int().min(1_000_000_000).max(9_999_999_999),
  pin: z.number().int(),
});

/**
 * The spec's description: with addresses registered at Ekart, pickup/return can be sent as just
 * `{ "name": "<alias>" }`, or left out when only one is registered.
 */
const aliasLocationSchema = z.object({ name: z.string().min(1) });

/**
 * `shipment` request schema. Fields the spec marks required are required here, except where its
 * own description says otherwise (return_reason for forward shipments, pickup/return locations
 * that Ekart autofills, length/width/height when templateName is used).
 */
export const createShipmentRequestSchema = z
  .looseObject({
    seller_name: z.string().min(1),
    seller_address: z.string().min(1),
    seller_gst_tin: z.string().min(1),
    seller_gst_amount: z.number().optional(),
    consignee_gst_amount: z.number(),
    integrated_gst_amount: z.number().optional(),
    ewbn: z.string().regex(/^\d{12}$/).optional(),
    order_number: z.string().min(1),
    invoice_number: z.string().min(1),
    invoice_date: z.string().min(1),
    consignee_gst_tin: z.string().optional(),
    consignee_name: z.string().min(1),
    consignee_alternate_phone: z.string().min(10),
    products_desc: z.string().min(1),
    payment_mode: z.enum(["COD", "Prepaid", "Pickup"]),
    category_of_goods: z.string().min(1),
    hsn_code: z.string().optional(),
    total_amount: z.number().min(1),
    tax_value: z.number().min(0),
    taxable_amount: z.number().min(1),
    commodity_value: z.string().min(1),
    cod_amount: z.number().min(0).max(49_999),
    quantity: z.number().int().min(1),
    templateName: z.string().optional(),
    weight: z.number().int().min(1),
    length: z.number().int().min(1).optional(),
    height: z.number().int().min(1).optional(),
    width: z.number().int().min(1).optional(),
    return_reason: z.string().optional(),
    drop_location: locationSchema,
    pickup_location: z.union([locationSchema, aliasLocationSchema]).optional(),
    return_location: z.union([locationSchema, aliasLocationSchema]).optional(),
    service: z.enum(["SURFACE", "EXPRESS"]),
  })
  .superRefine((s, ctx) => {
    const dims = [s.length, s.height, s.width].filter((v) => v !== undefined).length;
    if (s.templateName && dims > 0) {
      ctx.addIssue({ code: "custom", path: ["templateName"], message: "send templateName or length/width/height, not both" });
    } else if (!s.templateName && dims < 3) {
      ctx.addIssue({ code: "custom", path: ["length"], message: "length, width and height are required without templateName" });
    }
    if (s.payment_mode === "Pickup" && !s.return_reason) {
      ctx.addIssue({ code: "custom", path: ["return_reason"], message: "required for reverse (Pickup) shipments" });
    }
  });
export type EkartCreateShipmentRequest = z.infer<typeof createShipmentRequestSchema>;

// ---------------------------------------------------------------- webhooks (POST /api/v2/webhook docs)
/** `track_updated` webhook body. `id` is the Ekart tracking id; `wbn` the vendor waybill. */
export const trackUpdatedWebhookSchema = z.looseObject({
  id: z.string().min(1),
  status: z.string().min(1),
  ctime: z.number(),
  desc: z.string().nullish(),
  location: z.string().nullish(),
  attempts: z.union([z.string(), z.number()]).nullish(),
  pickupTime: z.number().nullish(),
  wbn: z.string().nullish(),
  orderNumber: z.string().nullish(),
  edd: z.number().nullish(),
});

/** GET /api/v2/serviceability/{pincode} with details (live: cod, max_cod_amount, forward_*, city, state). */
export const serviceabilityDetailSchema = z.looseObject({
  status: z.boolean(),
  pincode: z.union([z.number(), z.string()]).nullish(),
  remark: z.string().nullish(),
  details: z
    .looseObject({
      cod: z.boolean().nullish(),
      max_cod_amount: z.number().nullish(),
      forward_pickup: z.boolean().nullish(),
      forward_drop: z.boolean().nullish(),
      city: z.string().nullish(),
      state: z.string().nullish(),
    })
    .nullish(),
});

const money = z.union([z.string(), z.number()]).nullish();
/** POST /data/v3/serviceability: array of serviceability_v3_response. */
export const rateV3ResponseSchema = z.array(
  z.looseObject({
    tat: z.looseObject({ min: z.number().nullish(), max: z.number().nullish() }).nullish(),
    courierGroup: z.string().nullish(),
    forwardDeliveredCharges: z
      .looseObject({ forwardFreight: money, forwardFuelSurcharge: money, codCharges: money, deliveredTotalTax: money, totalForwardDeliveredEstimate: money })
      .nullish(),
    rtoDeliveredCharges: z.looseObject({ rtoFreight: money, rtoFuelSurcharge: money }).nullish(),
  }),
);

/** POST /api/v2/address: AcknowledgementAddress. */
export const addressAckSchema = z.looseObject({ status: z.boolean(), alias: z.string().nullish(), remark: z.string().nullish() });

/** POST /data/v2/generate/manifest: manifest_response. */
export const manifestResponseSchema = z.looseObject({ ctime: z.number().nullish(), manifestNumber: z.union([z.number(), z.string()]), manifestDownloadUrl: z.string() });
export type EkartRateRow = z.infer<typeof rateV3ResponseSchema>[number];
