/** Shared (server + client) types and defaults for the shipment form. */
export interface FormCourier {
  id: string;
  name: string;
  canBook: boolean;
  configured: boolean;
}

export interface ShipmentFormValues {
  mode: "book" | "track" | "draft";
  courier_id: string;
  awb: string;
  order_no: string;
  invoice_no: string;
  customer_name: string;
  customer_company: string;
  phone: string;
  email: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  weight_kg: string;
  length_cm: string;
  width_cm: string;
  height_cm: string;
  declared_value: string;
  currency: string;
  payment_type: "PREPAID" | "COD";
  cod_amount: string;
  items: { sku: string; name: string; batch_no: string; qty: string }[];
}

export const EMPTY_FORM: ShipmentFormValues = {
  mode: "track",
  courier_id: "",
  awb: "",
  order_no: "",
  invoice_no: "",
  customer_name: "",
  customer_company: "",
  phone: "",
  email: "",
  address1: "",
  address2: "",
  city: "",
  state: "",
  postal_code: "",
  country: "IN",
  weight_kg: "",
  length_cm: "",
  width_cm: "",
  height_cm: "",
  declared_value: "",
  currency: "INR",
  payment_type: "PREPAID",
  cod_amount: "",
  items: [{ sku: "", name: "", batch_no: "", qty: "1" }],
};

export interface SubmitResult {
  ok: boolean;
  message: string;
  id?: string;
  fieldErrors?: Record<string, string>;
}
