import { z } from "zod";

/**
 * Delhivery payload schemas, from the official docs summarised in docs/couriers/delhivery/README.md.
 * Only documented fields are named; objects are loose so everything else is kept in raw payloads.
 */

/** `Shipment.Status` (push webhook sample). */
export const statusSchema = z.looseObject({
  Status: z.string().min(1),
  StatusType: z.string().nullish(),
  StatusDateTime: z.string().min(1),
  StatusLocation: z.string().nullish(),
  Instructions: z.string().nullish(),
});

/** `Shipment` (push webhook sample). */
export const shipmentSchema = z.looseObject({
  AWB: z.union([z.string(), z.number()]).transform(String),
  Status: statusSchema,
  PickUpDate: z.string().nullish(),
  NSLCode: z.string().nullish(),
  Sortcode: z.string().nullish(),
  ReferenceNo: z.union([z.string(), z.number()]).nullish(),
});
export type DelhiveryShipment = z.infer<typeof shipmentSchema>;

/** Error body seen live for unknown AWBs (HTTP 200). */
export const errorBodySchema = z.looseObject({
  Success: z.boolean().optional(),
  Error: z.string().min(1),
  rmk: z.string().nullish(),
});

/**
 * Order creation (POST /api/cmu/create.json, docs: Package Order Creation/Manifestation API).
 * The documented response sample is an error; `packages` is the documented list of created
 * packages. TODO(courier-docs): the success package fields aren't documented; `waybill` (the
 * request's tracking-id key) is read and the whole body is kept as raw.
 */
export const createResponseSchema = z.looseObject({
  success: z.boolean().optional(),
  error: z.boolean().optional(),
  rmk: z.string().nullish(),
  upload_wbn: z.string().nullish(),
  packages: z
    .array(
      z.looseObject({
        waybill: z.union([z.string(), z.number()]).transform(String).nullish(),
        status: z.string().nullish(),
        remarks: z.union([z.string(), z.array(z.string())]).nullish(),
      }),
    )
    .default([]),
});

/** Cancel (POST /api/p/edit with cancellation "true"), documented 200 sample. */
export const cancelResponseSchema = z.looseObject({
  status: z.boolean(),
  waybill: z.union([z.string(), z.number()]).transform(String).nullish(),
  remark: z.string().nullish(),
});

/** Pincode serviceability (`/c/api/pin-codes/json/`), used by Test connection. */
export const pincodeResponseSchema = z.looseObject({ delivery_codes: z.array(z.unknown()) });

const n = z.union([z.number(), z.string()]).transform((v) => Number(v));

/** GET /api/kinko/v1/invoice/charges/.json: an array (docs sample and live). */
export const chargesResponseSchema = z.array(
  z.looseObject({
    total_amount: n,
    gross_amount: n.nullish(),
    charge_DL: n.nullish(),
    charge_COD: n.nullish(),
    charge_FS: n.nullish(),
    charge_FSC: n.nullish(),
    charged_weight: n.nullish(),
    zone: z.string().nullish(),
    tax_data: z.record(z.string(), z.union([z.number(), z.string(), z.null()])).nullish(),
  }),
);
export type DelhiveryCharges = z.infer<typeof chargesResponseSchema>[number];

/** delivery_codes[].postal_code (docs sample and live). */
export const pincodeDetailSchema = z.looseObject({
  pin: z.union([z.number(), z.string()]).nullish(),
  pre_paid: z.string().nullish(),
  cod: z.string().nullish(),
  pickup: z.string().nullish(),
  district: z.string().nullish(),
  state_code: z.string().nullish(),
  is_oda: z.string().nullish(),
  remarks: z.string().nullish(),
});

/** POST /fm/request/new/: 201 sample has pickup_id; errors {"error": ...} or {"pickup_location": ...}. */
export const pickupResponseSchema = z.looseObject({
  pickup_id: z.union([z.number(), z.string()]).nullish(),
  pickup_date: z.string().nullish(),
  pickup_time: z.string().nullish(),
  incoming_center_name: z.string().nullish(),
  error: z.string().nullish(),
  pickup_location: z.string().nullish(),
});

/** POST /api/backend/clientwarehouse/create/: {data: {..., message}} or {success: false, error}. */
export const warehouseResponseSchema = z.looseObject({
  data: z.looseObject({ message: z.unknown().optional(), name: z.string().nullish() }).nullish(),
  success: z.boolean().nullish(),
  error: z.unknown().optional(),
});
