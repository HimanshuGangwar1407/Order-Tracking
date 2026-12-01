/**
 * Bulk booking file (CSV / Excel): one row per parcel, or several rows with the same order_no for
 * several products. Pure: unit-tested.
 */
import { money } from "@/server/remittance/report";

export const BULK_COLUMNS = [
  "order_no",
  "receiver_name",
  "phone",
  "email",
  "address",
  "address2",
  "city",
  "state",
  "pin",
  "sku",
  "product",
  "batch_no",
  "qty",
  "unit_value",
  "weight_kg",
  "length_cm",
  "width_cm",
  "height_cm",
  "boxes",
  "payment",
  "cod_amount",
  "declared_value",
  "invoice_no",
  "category",
  "gst_amount",
] as const;

export const BULK_TEMPLATE = `${BULK_COLUMNS.join(",")}\nORD-1001,Asha Verma,9876543210,,12 MG Road,,New Delhi,Delhi,110001,VIT-C,Vitamin C 500mg,B24,2,250,1.2,20,15,10,1,COD,500,500,INV-1001,Nutritional supplements,0\n`;

export interface BulkParcel {
  /** Rows of the file this parcel came from (1-based, header = 1). */
  rows: number[];
  parcel: Record<string, unknown>;
}

const key = (h: string) => h.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Table → parcels in the shape `parcelSchema` validates (minus the pickup address). */
export function parseBulkFile(table: string[][]): { parcels: BulkParcel[]; problems: string[] } {
  const [header, ...body] = table;
  if (!header) return { parcels: [], problems: ["The file is empty."] };
  const idx = new Map(header.map((h, i) => [key(h), i]));
  const missing = ["receiver_name", "phone", "address", "city", "pin", "weight_kg", "payment"].filter((c) => !idx.has(c));
  if (missing.length) return { parcels: [], problems: [`Missing columns: ${missing.join(", ")}. Download the template for the layout.`] };
  const get = (row: string[], c: string) => (idx.has(c) ? (row[idx.get(c)!] ?? "").trim() : "");
  const n = (v: string) => (v === "" ? undefined : (money(v) ?? undefined));

  const byOrder = new Map<string, BulkParcel>();
  const parcels: BulkParcel[] = [];
  body.forEach((row, i) => {
    if (row.every((v) => !v?.trim())) return;
    const line = i + 2;
    const orderNo = get(row, "order_no");
    const item = get(row, "sku") || get(row, "product") ? { sku: get(row, "sku") || get(row, "product"), name: get(row, "product") || get(row, "sku"), batch_no: get(row, "batch_no"), qty: n(get(row, "qty")) ?? 1, unit_value: n(get(row, "unit_value")) ?? 0 } : null;
    const existing = orderNo ? byOrder.get(orderNo) : undefined;
    if (existing) {
      // Same order no.: another product line of the same parcel.
      existing.rows.push(line);
      if (item) (existing.parcel.items as unknown[]).push(item);
      return;
    }
    const payment = get(row, "payment").toUpperCase().startsWith("C") ? "COD" : "PREPAID";
    const p: BulkParcel = {
      rows: [line],
      parcel: {
        order_no: orderNo,
        receiver: { name: get(row, "receiver_name"), phone: get(row, "phone"), email: get(row, "email"), address1: get(row, "address"), address2: get(row, "address2"), city: get(row, "city"), state: get(row, "state"), postal_code: get(row, "pin").replace(/\D/g, ""), country: "IN" },
        items: item ? [item] : [],
        dead_kg: n(get(row, "weight_kg")),
        length_cm: n(get(row, "length_cm")),
        width_cm: n(get(row, "width_cm")),
        height_cm: n(get(row, "height_cm")),
        boxes: n(get(row, "boxes")) ?? 1,
        payment_type: payment,
        cod_amount: payment === "COD" ? n(get(row, "cod_amount")) : undefined,
        declared_value: n(get(row, "declared_value")),
        invoice_no: get(row, "invoice_no"),
        category: get(row, "category"),
        gst_amount: n(get(row, "gst_amount")) ?? 0,
        fragile: false,
        save_receiver: true,
      },
    };
    if (orderNo) byOrder.set(orderNo, p);
    parcels.push(p);
  });
  // Declared value defaults to the products' value.
  for (const p of parcels) {
    if (p.parcel.declared_value === undefined) {
      p.parcel.declared_value = (p.parcel.items as { qty: number; unit_value: number }[]).reduce((s, i) => s + i.qty * i.unit_value, 0);
    }
  }
  return { parcels, problems: [] };
}
