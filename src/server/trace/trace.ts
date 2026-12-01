import "server-only";
import { supabaseServer } from "@/lib/supabase/server";
import { STATUS_META } from "@/lib/status";
import type { NormalizedStatus } from "@/lib/couriers/types";
import type { Table } from "@/server/exports/formats";
import { sanitizeSearch } from "@/server/shipments/queries";

/**
 * Product trace (recalls / complaints): every shipment line whose SKU, product name or batch /
 * lot number matches, with who received it, when, through which courier and where it is now.
 */
export interface TraceRow {
  shipmentId: string;
  sku: string;
  product: string;
  batch: string | null;
  qty: number;
  orderNo: string;
  invoiceNo: string | null;
  awb: string | null;
  date: string;
  deliveredAt: string | null;
  customer: string;
  company: string | null;
  phone: string | null;
  city: string | null;
  state: string | null;
  country: string;
  courier: string | null;
  status: string;
}

export interface TraceFilters {
  q: string;
  exact: boolean;
  from?: string;
  to?: string;
}

export function parseTraceFilters(sp: Record<string, string | string[] | undefined>): TraceFilters {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const date = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  return { q: sanitizeSearch(one("q")).slice(0, 80), exact: one("exact") === "1", from: date(one("from")), to: date(one("to")) };
}

export async function traceProducts(f: TraceFilters, cap = 5000): Promise<TraceRow[]> {
  if (f.q.length < 2) return [];
  const db = await supabaseServer();
  const pattern = f.exact ? f.q : `%${f.q}%`;
  const op = "ilike";
  let query = db
    .from("shipment_items")
    .select(
      "sku, name, batch_no, qty, shipment:shipments!inner(id, order_no, invoice_no, awb, shipment_date, delivered_at, ship_to_name, ship_to_phone, ship_to_city, ship_to_state, ship_to_country, current_status, courier:couriers(name), customer:customers(name, company))",
    )
    .or(`sku.${op}.${pattern},name.${op}.${pattern},batch_no.${op}.${pattern}`);
  if (f.from) query = query.gte("shipment.shipment_date", `${f.from}T00:00:00+05:30`);
  if (f.to) query = query.lte("shipment.shipment_date", `${f.to}T23:59:59+05:30`);
  const { data, error } = await query.limit(cap);
  if (error) throw new Error(`Trace failed: ${error.message}`);
  return (data ?? [])
    .map((i) => ({
      shipmentId: i.shipment.id,
      sku: i.sku,
      product: i.name,
      batch: i.batch_no,
      qty: i.qty,
      orderNo: i.shipment.order_no,
      invoiceNo: i.shipment.invoice_no,
      awb: i.shipment.awb,
      date: i.shipment.shipment_date ?? "", // never null: coalesce(order_date, created_at)
      deliveredAt: i.shipment.delivered_at,
      customer: i.shipment.customer?.name ?? i.shipment.ship_to_name ?? "—",
      company: i.shipment.customer?.company ?? null,
      phone: i.shipment.ship_to_phone,
      city: i.shipment.ship_to_city,
      state: i.shipment.ship_to_state,
      country: i.shipment.ship_to_country,
      courier: i.shipment.courier?.name ?? null,
      status: i.shipment.current_status,
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

export interface TraceGroup {
  sku: string;
  product: string;
  batch: string | null;
  qty: number;
  shipments: number;
  customers: number;
  delivered: number;
  inTransit: number;
  returned: number;
  first: string;
  last: string;
}

/** Summary per SKU + batch. */
export function groupTrace(rows: TraceRow[]): TraceGroup[] {
  const map = new Map<string, TraceGroup & { cust: Set<string>; ships: Set<string> }>();
  for (const r of rows) {
    const key = `${r.sku}|${r.batch ?? ""}`;
    const g =
      map.get(key) ??
      { sku: r.sku, product: r.product, batch: r.batch, qty: 0, shipments: 0, customers: 0, delivered: 0, inTransit: 0, returned: 0, first: r.date, last: r.date, cust: new Set<string>(), ships: new Set<string>() };
    g.qty += r.qty;
    if (!g.ships.has(r.shipmentId)) {
      g.ships.add(r.shipmentId);
      if (r.status === "DELIVERED") g.delivered++;
      else if (r.status === "RTO_INITIATED" || r.status === "RTO_DELIVERED") g.returned++;
      else if (!["CANCELLED", "LOST", "DAMAGED"].includes(r.status)) g.inTransit++;
    }
    g.cust.add(r.company ?? r.customer);
    if (r.date < g.first) g.first = r.date;
    if (r.date > g.last) g.last = r.date;
    map.set(key, g);
  }
  return [...map.values()]
    .map(({ cust, ships, ...g }) => ({ ...g, customers: cust.size, shipments: ships.size }))
    .sort((a, b) => b.qty - a.qty);
}

export function traceTable(rows: TraceRow[], q: string, tz: string): Table<TraceRow> {
  const d = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)) : "");
  return {
    title: `Product trace: ${q}`,
    subtitle: `${rows.length} shipment lines · generated for recall / complaint handling`,
    columns: [
      { key: "sku", label: "SKU", value: (r) => r.sku },
      { key: "product", label: "Product", value: (r) => r.product, width: 1.8 },
      { key: "batch", label: "Batch / lot", value: (r) => r.batch },
      { key: "qty", label: "Qty", value: (r) => r.qty, numeric: true, width: 0.5 },
      { key: "date", label: "Shipped", value: (r) => d(r.date), width: 0.8 },
      { key: "delivered", label: "Delivered", value: (r) => d(r.deliveredAt), width: 0.8 },
      { key: "customer", label: "Customer / distributor", value: (r) => (r.company ? `${r.company} (${r.customer})` : r.customer), width: 1.8 },
      { key: "phone", label: "Phone", value: (r) => r.phone },
      { key: "city", label: "City", value: (r) => r.city },
      { key: "state", label: "State", value: (r) => r.state },
      { key: "country", label: "Country", value: (r) => r.country, width: 0.5 },
      { key: "order", label: "Order", value: (r) => r.orderNo },
      { key: "invoice", label: "Invoice", value: (r) => r.invoiceNo },
      { key: "awb", label: "AWB", value: (r) => r.awb, width: 1.2 },
      { key: "courier", label: "Courier", value: (r) => r.courier },
      { key: "status", label: "Status", value: (r) => STATUS_META[r.status as NormalizedStatus]?.label ?? r.status },
    ],
    rows,
  };
}
