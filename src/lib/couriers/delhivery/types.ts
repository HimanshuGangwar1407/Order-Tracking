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

/** Pincode serviceability (`/c/api/pin-codes/json/`), used by Test connection. */
export const pincodeResponseSchema = z.looseObject({ delivery_codes: z.array(z.unknown()) });
