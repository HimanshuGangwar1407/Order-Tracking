import type { ImportedShipment } from "./record";

/**
 * Courier report import (CSV / Excel exported from Delhivery One, the Ekart panel, Shipway…):
 * columns are mapped to fields once per courier and the mapping is saved, so later uploads of
 * the same export are one click. Pure: unit-tested.
 */
export const REPORT_FIELDS = [
  { key: "awb", label: "AWB / tracking ID", required: true },
  { key: "order_no", label: "Order no." },
  { key: "invoice_no", label: "Invoice no." },
  { key: "customer_name", label: "Customer name" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "address", label: "Address" },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "postal_code", label: "PIN code" },
  { key: "country", label: "Country" },
  { key: "sku", label: "SKU" },
  { key: "product", label: "Product" },
  { key: "qty", label: "Quantity" },
  { key: "weight", label: "Weight (kg)" },
  { key: "value", label: "Value" },
  { key: "payment", label: "Payment mode (COD / prepaid)" },
  { key: "cod_amount", label: "COD amount" },
  { key: "order_date", label: "Order / booking date" },
  { key: "pickup_date", label: "Pickup / dispatch date" },
] as const;
export type ReportField = (typeof REPORT_FIELDS)[number]["key"];
/** field → column header (as written in the file), or null when not in the file. */
export type ReportMapping = Partial<Record<ReportField, string | null>>;

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Header names couriers commonly use (matched case- and punctuation-insensitively). */
const ALIASES: Record<ReportField, string[]> = {
  awb: ["awb", "awbno", "awbnumber", "waybill", "waybillno", "waybillnumber", "trackingid", "trackingno", "trackingnumber", "wbn", "lrno", "shipmentid"],
  order_no: ["orderno", "orderid", "ordernumber", "order", "referenceno", "refno", "clientorderid", "sellerorderid"],
  invoice_no: ["invoiceno", "invoicenumber", "invoice", "sellerinvoice"],
  customer_name: ["consigneename", "consignee", "customername", "customer", "name", "buyername", "recipientname"],
  phone: ["consigneephone", "consigneecontact", "phone", "mobile", "contactno", "phonenumber", "customerphone"],
  email: ["email", "consigneeemail", "customeremail"],
  address: ["consigneeaddress", "address", "shippingaddress", "deliveryaddress", "address1"],
  city: ["destinationcity", "consigneecity", "city", "destination"],
  state: ["destinationstate", "consigneestate", "state"],
  postal_code: ["destinationpincode", "consigneepincode", "pincode", "pin", "zipcode", "postalcode"],
  country: ["country", "countrycode"],
  sku: ["sku", "productcode", "itemcode", "skucode"],
  product: ["productdescription", "productname", "product", "itemdescription", "description", "contents"],
  qty: ["quantity", "qty", "units", "noofitems"],
  weight: ["weightkg", "weight", "chargedweight", "deadweight", "actualweight"],
  value: ["declaredvalue", "invoicevalue", "ordervalue", "totalamount", "value", "productvalue"],
  payment: ["paymentmode", "paymenttype", "payment", "paymentmethod", "codprepaid"],
  cod_amount: ["codamount", "cod", "collectableamount", "codvalue"],
  order_date: ["orderdate", "bookingdate", "createdat", "manifestdate", "creationdate"],
  pickup_date: ["pickupdate", "pickedupdate", "dispatchdate", "shippeddate", "pickuptime"],
};

/** Saved mapping first (when its headers are in this file), else guesses from common names. */
export function guessMapping(headers: string[], saved: ReportMapping | null | undefined): ReportMapping {
  const byKey = new Map(headers.map((h) => [key(h), h]));
  const out: ReportMapping = {};
  for (const f of REPORT_FIELDS) {
    const fromSaved = saved?.[f.key];
    if (fromSaved && headers.includes(fromSaved)) {
      out[f.key] = fromSaved;
      continue;
    }
    if (saved && f.key in saved && saved[f.key] === null) {
      out[f.key] = null; // the user chose "not in the file" for this courier
      continue;
    }
    out[f.key] = ALIASES[f.key].map((a) => byKey.get(a)).find(Boolean) ?? null;
  }
  return out;
}

const num = (v: string | undefined) => {
  if (!v?.trim()) return null;
  const n = Number(v.replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** Dates in exports come as "2026-11-30", "30-11-2026", "30/11/2026 14:05" or ISO: read as IST. */
export function reportDate(v: string | undefined): string | null {
  const t = v?.trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}T${(m[4] ?? "00").padStart(2, "0")}:${m[5] ?? "00"}:${m[6] ?? "00"}+05:30`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}T${(m[4] ?? "00").padStart(2, "0")}:${m[5] ?? "00"}:${m[6] ?? "00"}+05:30`;
  return null;
}

export interface ReportParse {
  records: ImportedShipment[];
  rows: number;
  withoutAwb: number;
  problems: string[];
}

/** Table (header + rows) → one imported shipment per AWB (product rows of the same AWB merged). */
export function recordsFromReport(table: string[][], mapping: ReportMapping): ReportParse {
  const problems: string[] = [];
  if (table.length < 2) return { records: [], rows: 0, withoutAwb: 0, problems: ["The file has no rows below the header."] };
  if (!mapping.awb) return { records: [], rows: table.length - 1, withoutAwb: 0, problems: ["Choose which column holds the AWB / tracking ID."] };
  const headers = table[0]!;
  const idx = (f: ReportField) => (mapping[f] ? headers.indexOf(mapping[f]!) : -1);
  const cols = Object.fromEntries(REPORT_FIELDS.map((f) => [f.key, idx(f.key)])) as Record<ReportField, number>;
  const byAwb = new Map<string, ImportedShipment>();
  let withoutAwb = 0;
  for (const cells of table.slice(1)) {
    const g = (f: ReportField) => (cols[f] >= 0 ? (cells[cols[f]] ?? "").trim() : "");
    const awb = g("awb").replace(/\s+/g, "");
    if (!awb) {
      withoutAwb++;
      continue;
    }
    if (/^\d+(\.\d+)?e\+\d+$/i.test(awb)) {
      problems.push(`An AWB was changed by Excel into a number (${awb}): format that column as Text in the export and upload again.`);
      continue;
    }
    const payment = g("payment");
    const isCod = /cod|cash/i.test(payment) || (num(g("cod_amount")) ?? 0) > 0;
    const rec: ImportedShipment = byAwb.get(awb) ?? {
      awb,
      orderNo: g("order_no") || awb,
      invoiceNo: g("invoice_no") || null,
      customerName: g("customer_name") || null,
      phone: g("phone") || null,
      email: g("email") || null,
      address1: g("address") || null,
      city: g("city") || null,
      state: g("state") || null,
      postalCode: g("postal_code").replace(/\s+/g, "") || null,
      country: g("country") || null,
      items: [],
      weightKg: (() => {
        const w = num(g("weight"));
        return w && w > 0 ? (w > 100 ? w / 1000 : w) : null; // grams in some exports
      })(),
      declaredValue: num(g("value")),
      currency: "INR",
      paymentType: payment || g("cod_amount") ? (isCod ? "COD" : "PREPAID") : null,
      codAmount: isCod ? (num(g("cod_amount")) ?? num(g("value"))) : null,
      orderDate: reportDate(g("order_date")),
      pickupDate: reportDate(g("pickup_date")),
      raw: [],
    };
    const sku = g("sku") || g("product");
    if (sku) rec.items!.push({ sku: sku.slice(0, 60), name: (g("product") || sku).slice(0, 200), qty: Math.max(1, Math.round(num(g("qty")) ?? 1)) });
    (rec.raw as Record<string, string>[]).push(Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ""])));
    byAwb.set(awb, rec);
  }
  return { records: [...byAwb.values()], rows: table.length - 1, withoutAwb, problems: [...new Set(problems)] };
}
