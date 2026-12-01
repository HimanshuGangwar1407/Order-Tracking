import { z } from "zod";

/**
 * Shipway payload schemas, from the official API collection (docs/couriers/shipway/README.md).
 * Only documented fields are named; objects are loose so everything else is kept in raw payloads.
 */

const awb = z.union([z.string(), z.number()]).transform(String);

/** `tracking_details.shipment_track_activities[]` (shape of the docs' example responses). */
export const trackActivitySchema = z.looseObject({
  date: z.string().min(1),
  activity: z.string().min(1),
  location: z.string().nullish(),
});

/** `tracking_details.tracking_history[]` (shape given in the docs' field description). */
export const trackHistorySchema = z.looseObject({
  status: z.string().min(1),
  timestamp: z.string().min(1),
  location: z.string().nullish(),
  remarks: z.string().nullish(),
});

export const shipmentDetailSchema = z.looseObject({
  courier_id: z.union([z.string(), z.number()]).nullish(),
  courier_name: z.string().nullish(),
  order_id: z.union([z.string(), z.number()]).nullish(),
  pickup_date: z.string().nullish(),
  delivered_date: z.string().nullish(),
  current_status: z.string().nullish(),
  delivered_to: z.string().nullish(),
  destination: z.string().nullish(),
  consignee_name: z.string().nullish(),
  origin: z.string().nullish(),
});

export const trackingDetailsSchema = z.looseObject({
  shipment_status: z.string().min(1),
  reason_code: z.string().nullish(),
  description: z.string().nullish(),
  shipment_details: z.array(shipmentDetailSchema).nullish(),
  track_url: z.string().nullish(),
  shipment_track_activities: z.array(trackActivitySchema).nullish(),
  tracking_history: z.array(trackHistorySchema).nullish(),
});

/** One element of the `GET /api/tracking` response array: details, or `error` ("AWB not found"). */
export const trackItemSchema = z.looseObject({
  awb,
  error: z.string().nullish(),
  tracking_details: trackingDetailsSchema.nullish(),
});
export type ShipwayTrackItem = z.infer<typeof trackItemSchema>;

export const trackResponseSchema = z.array(trackItemSchema);

/** `api_input.scans` entries in the webhook ("Callback Response format"). */
export const webhookScanSchema = z.looseObject({
  time: z.string().min(1),
  status: z.string().min(1),
  location: z.string().nullish(),
});

/** Webhook payload ("Callback Response format (Webhooks)"). */
export const webhookSchema = z.looseObject({
  awbno: awb,
  current_status: z.string().min(1),
  status_time: z.string().nullish(),
  scans_current_status: z.string().nullish(),
  scans_current_status_time: z.string().nullish(),
  expected_delivery_date: z.string().nullish(),
  order_id: z.union([z.string(), z.number()]).nullish(),
  api_input: z
    .looseObject({
      current_status_desc: z.string().nullish(),
      // Documented as an object keyed "0", "1", … (newest first); arrays are accepted too.
      scans: z.union([z.array(webhookScanSchema), z.record(z.string(), webhookScanSchema)]).nullish(),
    })
    .nullish(),
});
export type ShipwayWebhook = z.infer<typeof webhookSchema>;

/** POST /api/v2orders ("Push order with label generation"), documented 201 / 200 samples. */
export const pushOrderResponseSchema = z.looseObject({
  success: z.boolean(),
  message: z.string().nullish(),
  awb_response: z
    .looseObject({
      success: z.boolean().nullish(),
      message: z.string().nullish(),
      AWB: z.union([z.string(), z.number()]).transform(String).nullish(),
      carrier_id: z.union([z.string(), z.number()]).nullish(),
      shipping_url: z.string().nullish(),
    })
    .nullish(),
});

/** POST /api/Cancel/, documented samples. */
export const cancelResponseSchema = z.looseObject({
  success: z.boolean(),
  error: z.boolean().nullish(),
  message: z.string().nullish(),
  shipment_success_tracking_numbers: z.string().nullish(),
  shipment_failed_tracking_numbers: z.string().nullish(),
  invalid_tracking_numbers: z.string().nullish(),
});

/** `GET /api/pincodeserviceable` (used by Test connection). `message` is a list or a sentence. */
export const pincodeResponseSchema = z.looseObject({
  success: z.union([z.number(), z.boolean(), z.string()]),
  error: z.string().nullish(),
  message: z.unknown(),
});

const num = z.union([z.number(), z.string()]).transform((v) => Number(v));

/** GET /api/getshipwaycarrierrates (docs "Carrier Rates"; cod_charges seen live for COD). */
export const rateResponseSchema = z.looseObject({
  success: z.union([z.string(), z.number(), z.boolean()]).nullish(),
  message: z.unknown().optional(),
  rate_card: z
    .array(
      z.looseObject({
        carrier_id: z.union([z.number(), z.string()]).transform(String),
        courier_name: z.string(),
        delivery_charge: num,
        rto_charge: num.nullish(),
        cod_charges: num.nullish(),
        charged_weight: num.nullish(),
        zone: z.union([z.number(), z.string()]).nullish(),
      }),
    )
    .nullish(),
});

/** POST /api/warehouse/ (docs "Create Warehouse"). */
export const warehouseCreateResponseSchema = z.looseObject({
  success: z.union([z.boolean(), z.number(), z.string()]).nullish(),
  error: z.unknown().optional(),
  message: z.string().nullish(),
  warehouse_response: z.union([z.looseObject({ warehouse_id: z.union([z.number(), z.string()]).transform(String) }), z.array(z.unknown())]).nullish(),
});

/** GET /api/getwarehouses (docs "Warehouse"): message is an object keyed by warehouse id. */
export const warehousesResponseSchema = z.looseObject({
  message: z.union([
    z.record(z.string(), z.looseObject({ warehouse_id: z.union([z.number(), z.string()]).transform(String), title: z.string().nullish(), pincode: z.union([z.number(), z.string()]).transform(String).nullish(), default: z.union([z.string(), z.number()]).nullish() })),
    z.string(),
    z.array(z.unknown()),
  ]),
});

/** POST /api/createpickup/ (docs "Pickup Create"): only error samples are documented. */
export const pickupResponseSchema = z.looseObject({
  success: z.unknown().optional(),
  error: z.unknown().optional(),
  message: z.unknown().optional(),
});

/** POST /api/Createmanifest/ (docs "Create Order Manifest"). */
export const manifestResponseSchema = z.looseObject({
  status: z.unknown().optional(),
  success: z.unknown().optional(),
  error: z.unknown().optional(),
  message: z.string().nullish(),
  "manifest ids": z.union([z.string(), z.number()]).nullish(),
});
