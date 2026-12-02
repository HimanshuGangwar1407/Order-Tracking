/**
 * Analytics uploads (pure: unit-tested): product costs and prices, and sales from another system
 * (e.g. the accounting / billing software) for orders not shipped through these couriers.
 */
import { reportDate } from "@/server/imports/report";
import { money } from "@/server/remittance/report";

const key = (h: string) => h.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

export interface ProductUpload {
  sku: string;
  name?: string;
  cost_price?: number | null;
  selling_price?: number | null;
  category?: string | null;
  gst_percent?: number | null;
}

/** sku (required), name, cost_price, selling_price, category, gst_percent. Empty cells leave the value unchanged. */
export function parseProductsFile(table: string[][]): { rows: ProductUpload[]; problems: string[] } {
  const [header, ...body] = table;
  if (!header) return { rows: [], problems: ["The file is empty."] };
  const idx = new Map(header.map((h, i) => [key(h), i]));
  const alias = (...names: string[]) => names.map((n) => idx.get(n)).find((i) => i !== undefined);
  const c = { sku: alias("sku", "product_code", "item_code"), name: alias("name", "product", "product_name"), cost: alias("cost_price", "cost", "purchase_price", "unit_cost"), sell: alias("selling_price", "price", "mrp", "sale_price"), cat: alias("category", "product_category"), gst: alias("gst_percent", "gst", "gst_rate", "tax_rate") };
  if (c.sku === undefined) return { rows: [], problems: ["Column needed: sku (optional: name, cost_price, selling_price, category, gst_percent)."] };
  const rows: ProductUpload[] = [];
  const problems: string[] = [];
  body.forEach((row, i) => {
    if (row.every((v) => !v?.trim())) return;
    const sku = (row[c.sku!] ?? "").trim();
    if (!sku) return problems.push(`Row ${i + 2}: no SKU.`);
    const r: ProductUpload = { sku };
    const cell = (j: number | undefined) => (j === undefined ? "" : (row[j] ?? "").trim());
    if (cell(c.name)) r.name = cell(c.name);
    for (const [k, j] of [["cost_price", c.cost], ["selling_price", c.sell], ["gst_percent", c.gst]] as const) {
      if (!cell(j)) continue;
      const v = money(cell(j).replace("%", ""));
      if (v === null || v < 0 || (k === "gst_percent" && v > 100)) problems.push(`Row ${i + 2}: ${k} "${cell(j)}" isn't a valid amount.`);
      else r[k] = v;
    }
    if (cell(c.cat)) r.category = cell(c.cat);
    rows.push(r);
  });
  return { rows, problems };
}

export interface SaleUpload {
  order_no: string;
  sale_date: string;
  customer: string | null;
  state: string | null;
  city: string | null;
  postal_code: string | null;
  payment_type: "PREPAID" | "COD" | null;
  sku: string;
  product: string | null;
  category: string | null;
  qty: number;
  value: number;
  cost: number | null;
}

/**
 * Sales rows: order_no, date, value (required); customer, state, city, pin, payment, sku, product,
 * category, qty, cost (optional). One row per order line; the same order_no + sku updates it.
 */
export function parseSalesFile(table: string[][]): { rows: SaleUpload[]; problems: string[] } {
  const [header, ...body] = table;
  if (!header) return { rows: [], problems: ["The file is empty."] };
  const idx = new Map(header.map((h, i) => [key(h), i]));
  const alias = (...names: string[]) => names.map((n) => idx.get(n)).find((i) => i !== undefined);
  const c = {
    order: alias("order_no", "order_id", "invoice_no", "invoice_number", "bill_no", "voucher_no"),
    date: alias("date", "sale_date", "invoice_date", "order_date", "bill_date"),
    value: alias("value", "amount", "total", "invoice_value", "net_amount", "sale_value", "line_total"),
    customer: alias("customer", "customer_name", "party", "party_name", "buyer"),
    state: alias("state", "place_of_supply"),
    city: alias("city"),
    pin: alias("pin", "pincode", "postal_code", "zip"),
    payment: alias("payment", "payment_type", "payment_mode"),
    sku: alias("sku", "item_code", "product_code"),
    product: alias("product", "item", "item_name", "product_name"),
    category: alias("category", "product_category"),
    qty: alias("qty", "quantity", "units"),
    cost: alias("cost", "cost_price", "purchase_cost"),
  };
  const missing = (["order", "date", "value"] as const).filter((k) => c[k] === undefined);
  if (missing.length) return { rows: [], problems: [`Columns needed: order_no, date, value (missing: ${missing.join(", ")}).`] };
  const rows: SaleUpload[] = [];
  const problems: string[] = [];
  const cell = (row: string[], j: number | undefined) => (j === undefined ? "" : (row[j] ?? "").trim());
  body.forEach((row, i) => {
    if (row.every((v) => !v?.trim())) return;
    const order = cell(row, c.order);
    const date = reportDate(cell(row, c.date))?.slice(0, 10);
    const value = money(cell(row, c.value));
    if (!order || !date || value === null || value < 0) return problems.push(`Row ${i + 2}: needs an order no., a date and a value.`);
    const pay = cell(row, c.payment).toUpperCase();
    rows.push({
      order_no: order,
      sale_date: date,
      customer: cell(row, c.customer) || null,
      state: cell(row, c.state) || null,
      city: cell(row, c.city) || null,
      postal_code: cell(row, c.pin) || null,
      payment_type: pay.startsWith("C") ? "COD" : pay ? "PREPAID" : null,
      sku: cell(row, c.sku),
      product: cell(row, c.product) || null,
      category: cell(row, c.category) || null,
      qty: Math.max(1, Math.round(money(cell(row, c.qty)) ?? 1)),
      value,
      cost: money(cell(row, c.cost)),
    });
  });
  return { rows, problems };
}
