/**
 * Account-level booking settings per courier (stored in couriers.settings.create_defaults and
 * merged into every booking). Field names are the couriers' own documented keys.
 */
export interface BookingField {
  key: string;
  label: string;
  required?: boolean;
  help?: string;
  type?: "text" | "number" | "select";
  options?: string[];
  /** Stored as {"name": value} (Ekart pickup/return location alias). */
  alias?: boolean;
}

export const BOOKING_FIELDS: Record<string, BookingField[]> = {
  delhivery: [
    { key: "pickup_location", label: "Pickup location (warehouse name)", required: true, help: "Exactly as registered with Delhivery (case-sensitive)." },
    { key: "shipping_mode", label: "Shipping mode", type: "select", options: ["Surface", "Express"] },
    { key: "seller_name", label: "Seller name" },
    { key: "seller_add", label: "Seller address" },
    { key: "seller_gst_tin", label: "Seller GST TIN" },
    { key: "hsn_code", label: "HSN code (default)" },
    { key: "return_add", label: "Return address" },
    { key: "return_city", label: "Return city" },
    { key: "return_state", label: "Return state" },
    { key: "return_pin", label: "Return PIN" },
    { key: "return_phone", label: "Return phone" },
  ],
  ekart: [
    { key: "seller_name", label: "Seller name", required: true },
    { key: "seller_address", label: "Seller address", required: true },
    { key: "seller_gst_tin", label: "Seller GST TIN", required: true },
    { key: "category_of_goods", label: "Category of goods", required: true, help: "e.g. Health & Wellness" },
    { key: "service", label: "Service", required: true, type: "select", options: ["SURFACE", "EXPRESS"] },
    { key: "tax_value", label: "Tax value (default)", type: "number", required: true, help: "GST amount included in the order value; 0 if not applicable." },
    { key: "consignee_gst_amount", label: "Consignee GST amount (default)", type: "number", required: true },
    { key: "hsn_code", label: "HSN code (default)" },
    { key: "pickup_location", label: "Pickup location alias", alias: true, help: "Name of a pickup address saved in Ekart; empty = Ekart's default." },
    { key: "return_location", label: "Return location alias", alias: true },
  ],
  shipway: [
    { key: "warehouse_id", label: "Warehouse ID", required: true, help: "Shipway → Warehouses (numeric ID)." },
    { key: "return_warehouse_id", label: "Return warehouse ID", required: true },
    { key: "carrier_id", label: "Carrier ID", help: "Empty = Shipway's recommended carrier." },
  ],
};

/** Which required booking settings are still missing. */
export function missingBookingFields(code: string, defaults: Record<string, unknown>): string[] {
  return (BOOKING_FIELDS[code] ?? []).filter((f) => f.required && (defaults[f.key] === undefined || defaults[f.key] === "")).map((f) => f.label);
}
