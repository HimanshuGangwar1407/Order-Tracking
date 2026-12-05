// Not marked server-only: the scheduled-report cron reuses it with the system client.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { STATUS_META } from "@/lib/status";
import type { NormalizedStatus } from "@/lib/couriers/types";
import { RTO_REASONS, RTO_STATUS_LABELS, COD_STATUS_LABELS } from "@/lib/returns";
import type { Column, Table } from "@/server/exports/formats";

type Db = SupabaseClient<Database>;

export interface ReportRange {
  from: string; // yyyy-mm-dd (IST)
  to: string; // yyyy-mm-dd (IST), inclusive
}

export interface ReportResult {
  table: Table<Record<string, unknown>>;
  /** Headline numbers shown above the preview. */
  summary: { label: string; value: string }[];
}

export interface ReportDef {
  key: string;
  title: string;
  description: string;
  /**
   * "analytics": reads the analytics fact tables (no RLS), so it must be built with the service-role
   * client, and only for users who may see costs (checked by the caller).
   */
  restricted?: "analytics";
  build: (db: Db, range: ReportRange, tz: string) => Promise<ReportResult>;
}

const DAY = 86_400_000;
const startTs = (d: string) => `${d}T00:00:00+05:30`;
const endTs = (d: string) => new Date(Date.parse(`${d}T00:00:00+05:30`) + DAY).toISOString();
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");
const statusLabel = (s: string) => STATUS_META[s as NormalizedStatus]?.label ?? s;
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
function day(iso: string | null | undefined, tz: string) {
  return iso ? new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)) : "";
}
const col = (key: string, label: string, opts: Partial<Column<Record<string, unknown>>> = {}): Column<Record<string, unknown>> => ({ key, label, value: (r) => r[key] as string | number | null, ...opts });

/** Fetch all shipments of the period with the columns reports need (paged). */
async function shipmentsIn(db: Db, range: ReportRange, select: string) {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db
      .from("shipments")
      .select(select)
      .gte("shipment_date", startTs(range.from))
      .lt("shipment_date", endTs(range.to))
      .order("created_at")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export const REPORTS: ReportDef[] = [
  {
    key: "sla",
    title: "SLA breach",
    description: "Shipments delivered after their expected date, or still undelivered past it.",
    async build(db, range, tz) {
      const rows = await shipmentsIn(db, range, "awb, order_no, current_status, dispatched_at, edd, delivered_at, ship_to_city, ship_to_state, ship_to_name, courier:couriers(name)");
      const now = Date.now();
      const breaches = rows
        .filter((s) => s.edd && !["CANCELLED"].includes(s.current_status as string))
        .map((s): Record<string, unknown> & { late: number } => {
          const edd = Date.parse(`${s.edd}T23:59:59+05:30`);
          const end = s.delivered_at ? Date.parse(s.delivered_at as string) : ["RTO_DELIVERED", "LOST"].includes(s.current_status as string) ? null : now;
          const late = end !== null ? Math.ceil((end - edd) / DAY) : 0;
          return { ...s, late };
        })
        .filter((s) => s.late > 0)
        .sort((a, b) => b.late - a.late);
      const withEdd = rows.filter((s) => s.edd).length;
      return {
        summary: [
          { label: "Shipments with an EDD", value: String(withEdd) },
          { label: "SLA breaches", value: String(breaches.length) },
          { label: "Breach rate", value: pct(breaches.length, withEdd) },
          { label: "Still undelivered", value: String(breaches.filter((b) => !b.delivered_at).length) },
        ],
        table: {
          title: "SLA breach report",
          subtitle: `${range.from} to ${range.to}`,
          rows: breaches.map((b) => ({ ...b, courier: (b.courier as { name: string } | null)?.name ?? "", status: statusLabel(b.current_status as string), dispatched: day(b.dispatched_at as string, tz), delivered: day(b.delivered_at as string, tz) })),
          columns: [
            col("awb", "AWB", { width: 1.3 }),
            col("order_no", "Order"),
            col("courier", "Courier"),
            col("ship_to_city", "City"),
            col("ship_to_state", "State"),
            col("dispatched", "Dispatched"),
            col("edd", "EDD"),
            col("delivered", "Delivered"),
            col("late", "Days late", { numeric: true, width: 0.7 }),
            col("status", "Status"),
          ],
        },
      };
    },
  },
  {
    key: "courier",
    title: "Courier performance",
    description: "Volume, on-time %, average transit days, RTO % and NDR % per courier.",
    async build(db, range) {
      const { data, error } = await db.rpc("courier_performance", { from_ts: startTs(range.from), to_ts: endTs(range.to), by_state: false });
      if (error) throw new Error(error.message);
      const rows = (data ?? []).map((p) => ({
        courier: p.courier_name,
        total: Number(p.total),
        delivered: Number(p.delivered),
        on_time: pct(Number(p.on_time), Number(p.delivered_with_edd)),
        avg_days: p.avg_transit_days ?? "",
        rto: pct(Number(p.rto), Number(p.total)),
        ndr: pct(Number(p.ndr), Number(p.total)),
        delayed: Number(p.delayed),
      }));
      const total = rows.reduce((n, r) => n + r.total, 0);
      return {
        summary: [
          { label: "Couriers", value: String(rows.length) },
          { label: "Shipments", value: String(total) },
          { label: "Delivered", value: String(rows.reduce((n, r) => n + r.delivered, 0)) },
        ],
        table: {
          title: "Courier performance",
          subtitle: `${range.from} to ${range.to}`,
          rows,
          columns: [
            col("courier", "Courier", { width: 1.4 }),
            col("total", "Shipments", { numeric: true }),
            col("delivered", "Delivered", { numeric: true }),
            col("on_time", "On-time %", { numeric: true }),
            col("avg_days", "Avg transit days", { numeric: true }),
            col("rto", "RTO %", { numeric: true }),
            col("ndr", "NDR %", { numeric: true }),
            col("delayed", "Delayed", { numeric: true }),
          ],
        },
      };
    },
  },
  {
    key: "region",
    title: "Region / state / country",
    description: "Shipments, deliveries, returns, delays and COD by country and state.",
    async build(db, range) {
      const { data, error } = await db.rpc("region_breakdown", { from_ts: startTs(range.from), to_ts: endTs(range.to) });
      if (error) throw new Error(error.message);
      const rows = (data ?? []).map((r) => ({ country: r.country, state: r.state, total: Number(r.total), delivered: Number(r.delivered), rto: Number(r.rto), rto_pct: pct(Number(r.rto), Number(r.total)), delayed: Number(r.delayed), cod: Number(r.cod_amount) }));
      return {
        summary: [
          { label: "Countries", value: String(new Set(rows.map((r) => r.country)).size) },
          { label: "States / regions", value: String(rows.length) },
          { label: "Top region", value: rows[0] ? `${rows[0].state} (${rows[0].total})` : "—" },
        ],
        table: {
          title: "Region report",
          subtitle: `${range.from} to ${range.to}`,
          rows,
          columns: [
            col("country", "Country", { width: 0.6 }),
            col("state", "State", { width: 1.4 }),
            col("total", "Shipments", { numeric: true }),
            col("delivered", "Delivered", { numeric: true }),
            col("rto", "RTO", { numeric: true }),
            col("rto_pct", "RTO %", { numeric: true }),
            col("delayed", "Delayed", { numeric: true }),
            col("cod", "COD amount", { numeric: true }),
          ],
        },
      };
    },
  },
  {
    key: "customer",
    title: "Customer-wise",
    description: "Shipments, deliveries, returns, order value and COD per customer or distributor.",
    async build(db, range) {
      const rows = await shipmentsIn(db, range, "ship_to_name, ship_to_city, current_status, payment_type, cod_amount, declared_value, customer:customers(name, company)");
      const map = new Map<string, { customer: string; city: string; total: number; delivered: number; rto: number; value: number; cod: number }>();
      for (const s of rows) {
        const c = s.customer as { name: string; company: string | null } | null;
        const name = c?.company ?? c?.name ?? (s.ship_to_name as string) ?? "Unknown";
        const g = map.get(name) ?? { customer: name, city: (s.ship_to_city as string) ?? "", total: 0, delivered: 0, rto: 0, value: 0, cod: 0 };
        g.total++;
        if (s.current_status === "DELIVERED") g.delivered++;
        if (s.current_status === "RTO_INITIATED" || s.current_status === "RTO_DELIVERED") g.rto++;
        g.value += Number(s.declared_value ?? 0);
        if (s.payment_type === "COD") g.cod += Number(s.cod_amount ?? 0);
        map.set(name, g);
      }
      const list = [...map.values()].sort((a, b) => b.total - a.total).map((g) => ({ ...g, rto_pct: pct(g.rto, g.total) }));
      return {
        summary: [
          { label: "Customers", value: String(list.length) },
          { label: "Order value", value: inr(list.reduce((n, g) => n + g.value, 0)) },
          { label: "Top customer", value: list[0] ? `${list[0].customer} (${list[0].total})` : "—" },
        ],
        table: {
          title: "Customer report",
          subtitle: `${range.from} to ${range.to}`,
          rows: list,
          columns: [
            col("customer", "Customer / distributor", { width: 1.8 }),
            col("city", "City"),
            col("total", "Shipments", { numeric: true }),
            col("delivered", "Delivered", { numeric: true }),
            col("rto", "RTO", { numeric: true }),
            col("rto_pct", "RTO %", { numeric: true }),
            col("value", "Order value", { numeric: true }),
            col("cod", "COD amount", { numeric: true }),
          ],
        },
      };
    },
  },
  {
    key: "product",
    title: "Product-wise",
    description: "Units shipped, delivered and returned per SKU, with the number of batches.",
    async build(db, range) {
      const { data, error } = await db
        .from("shipment_items")
        .select("sku, name, batch_no, qty, shipment:shipments!inner(shipment_date, current_status)")
        .gte("shipment.shipment_date", startTs(range.from))
        .lt("shipment.shipment_date", endTs(range.to))
        .limit(50_000);
      if (error) throw new Error(error.message);
      const map = new Map<string, { sku: string; product: string; units: number; shipments: number; delivered: number; returned: number; batches: Set<string> }>();
      for (const i of data ?? []) {
        const g = map.get(i.sku) ?? { sku: i.sku, product: i.name, units: 0, shipments: 0, delivered: 0, returned: 0, batches: new Set<string>() };
        g.units += i.qty;
        g.shipments++;
        if (i.shipment.current_status === "DELIVERED") g.delivered += i.qty;
        if (i.shipment.current_status === "RTO_INITIATED" || i.shipment.current_status === "RTO_DELIVERED") g.returned += i.qty;
        if (i.batch_no) g.batches.add(i.batch_no);
        map.set(i.sku, g);
      }
      const list = [...map.values()].map(({ batches, ...g }) => ({ ...g, batches: batches.size, return_pct: pct(g.returned, g.units) })).sort((a, b) => b.units - a.units);
      return {
        summary: [
          { label: "SKUs", value: String(list.length) },
          { label: "Units shipped", value: String(list.reduce((n, g) => n + g.units, 0)) },
          { label: "Units returned", value: String(list.reduce((n, g) => n + g.returned, 0)) },
        ],
        table: {
          title: "Product report",
          subtitle: `${range.from} to ${range.to}`,
          rows: list,
          columns: [
            col("sku", "SKU"),
            col("product", "Product", { width: 2 }),
            col("units", "Units", { numeric: true }),
            col("shipments", "Shipments", { numeric: true }),
            col("delivered", "Units delivered", { numeric: true }),
            col("returned", "Units returned", { numeric: true }),
            col("return_pct", "Return %", { numeric: true }),
            col("batches", "Batches", { numeric: true }),
          ],
        },
      };
    },
  },
  {
    key: "cod",
    title: "COD reconciliation",
    description: "Every COD shipment: amount, collected (delivered), expected and actual remittance (UTR, remittance ID), and what is pending or overdue, per courier.",
    async build(db, range, tz) {
      const { data, error } = await db
        .from("cod_records")
        .select("amount, status, collected_at, remitted_at, remittance_ref, remitted_amount, utr, expected_remittance_on, shipment:shipments!inner(awb, order_no, shipment_date, current_status, delivered_at, is_demo, aggregator_courier_id, courier:couriers(name))")
        .eq("shipment.is_demo", false)
        .gte("shipment.shipment_date", startTs(range.from))
        .lt("shipment.shipment_date", endTs(range.to))
        .limit(50_000);
      if (error) throw new Error(error.message);
      const now = Date.now();
      const today = day(new Date(now).toISOString(), "Asia/Kolkata");
      const { data: couriers } = await db.from("couriers").select("id, name");
      const nameOf = new Map((couriers ?? []).map((c) => [c.id, c.name]));
      const rows = (data ?? []).map((c) => ({
        awb: c.shipment.awb,
        order_no: c.shipment.order_no,
        courier: c.shipment.courier?.name ?? "",
        paid_by: (c.shipment.aggregator_courier_id && nameOf.get(c.shipment.aggregator_courier_id)) || (c.shipment.courier?.name ?? ""),
        amount: Number(c.amount),
        status: COD_STATUS_LABELS[c.status] ?? c.status,
        shipment_status: statusLabel(c.shipment.current_status),
        collected: day(c.collected_at, tz),
        remitted: day(c.remitted_at, tz),
        ref: c.remittance_ref ?? "",
        utr: c.utr ?? "",
        expected: c.expected_remittance_on ?? "",
        remitted_amount: c.remitted_amount ?? "",
        days_pending: c.status === "COLLECTED" && c.collected_at ? Math.floor((now - Date.parse(c.collected_at)) / DAY) : "",
        overdue_days: c.status === "COLLECTED" && c.expected_remittance_on && c.expected_remittance_on < today ? Math.round((Date.parse(today) - Date.parse(c.expected_remittance_on)) / DAY) : "",
      }));
      const overdue = (data ?? []).filter((c) => c.status === "COLLECTED" && c.expected_remittance_on && c.expected_remittance_on < today).reduce((n, c) => n + Number(c.amount), 0);
      const sum = (st: string) => (data ?? []).filter((c) => c.status === st).reduce((n, c) => n + Number(c.amount), 0);
      return {
        summary: [
          { label: "COD shipments", value: String(rows.length) },
          { label: "Pending (not collected)", value: inr(sum("PENDING")) },
          { label: "Collected, awaiting remittance", value: inr(sum("COLLECTED")) },
          { label: "Overdue (past expected date)", value: inr(overdue) },
          { label: "Remitted", value: inr(sum("REMITTED")) },
          { label: "Disputed", value: inr(sum("DISPUTED")) },
        ],
        table: {
          title: "COD reconciliation",
          subtitle: `${range.from} to ${range.to}`,
          rows,
          columns: [
            col("awb", "AWB", { width: 1.3 }),
            col("order_no", "Order"),
            col("courier", "Carried by"),
            col("paid_by", "Paid by"),
            col("amount", "COD amount", { numeric: true }),
            col("status", "COD status", { width: 1.2 }),
            col("shipment_status", "Shipment"),
            col("collected", "Collected"),
            col("remitted", "Remitted"),
            col("expected", "Expected by"),
            col("ref", "Remittance ID"),
            col("utr", "UTR"),
            col("remitted_amount", "Remitted amount", { numeric: true }),
            col("days_pending", "Days awaiting", { numeric: true }),
            col("overdue_days", "Days overdue", { numeric: true }),
          ],
        },
      };
    },
  },
  {
    key: "cod_remittances",
    title: "COD remittances",
    description: "Every courier remittance by remittance date: UTR, gross COD, freight / COD / RTO / other deductions, net paid, shipments and bank receipt.",
    async build(db, range) {
      const { data, error } = await db
        .from("remittances")
        .select("remittance_ref, utr, remitted_on, status, gross_amount, freight_deduction, cod_charges, rto_charges, other_deductions, net_amount, bank_received_on, bank_amount, courier:couriers(name), items:remittance_items(count)")
        .eq("is_demo", false)
        .gte("remitted_on", range.from)
        .lte("remitted_on", range.to)
        .order("remitted_on")
        .limit(50_000);
      if (error) throw new Error(error.message);
      const n = (v: unknown) => Number(v ?? 0);
      const rows = (data ?? []).map((r) => ({
        date: r.remitted_on ?? "",
        courier: r.courier?.name ?? "",
        ref: r.remittance_ref,
        utr: r.utr ?? "",
        status: r.status === "REMITTED" ? "Remitted" : r.status === "PROCESSING" ? "Processing" : "Pending",
        gross: n(r.gross_amount),
        freight: n(r.freight_deduction),
        cod_charges: n(r.cod_charges),
        rto_charges: n(r.rto_charges),
        other: n(r.other_deductions),
        net: n(r.net_amount),
        shipments: Array.isArray(r.items) ? n((r.items[0] as { count?: number } | undefined)?.count) : 0,
        bank: r.bank_received_on ? `${r.bank_received_on} ${inr(n(r.bank_amount))}` : "",
      }));
      const total = (k: "gross" | "freight" | "cod_charges" | "rto_charges" | "other" | "net") => rows.filter((r) => r.status === "Remitted").reduce((s, r) => s + r[k], 0);
      return {
        summary: [
          { label: "Remittances", value: String(rows.length) },
          { label: "Gross COD remitted", value: inr(total("gross")) },
          { label: "Deductions", value: inr(total("freight") + total("cod_charges") + total("rto_charges") + total("other")) },
          { label: "Net paid", value: inr(total("net")) },
        ],
        table: {
          title: "COD remittances",
          subtitle: `${range.from} to ${range.to}`,
          rows,
          columns: [
            col("date", "Date"),
            col("courier", "Courier"),
            col("ref", "Remittance ID", { width: 1.3 }),
            col("utr", "UTR", { width: 1.3 }),
            col("status", "Status"),
            col("gross", "Gross", { numeric: true }),
            col("freight", "Freight", { numeric: true }),
            col("cod_charges", "COD charges", { numeric: true }),
            col("rto_charges", "RTO charges", { numeric: true }),
            col("other", "Other", { numeric: true }),
            col("net", "Net", { numeric: true }),
            col("shipments", "Shipments", { numeric: true }),
            col("bank", "In bank", { width: 1.3 }),
          ],
        },
      };
    },
  },
  {
    key: "analytics_monthly",
    title: "Monthly analytics summary",
    description: "Per month: orders, net sales, forward delivery cost, return charges, delivery cost %, net realisation and Delivery ROI (website orders from Shopify, phone orders from courier shipments).",
    restricted: "analytics",
    async build(db, range) {
      const { loadAnalytics } = await import("@/server/analytics/load");
      const { analyticsTable } = await import("@/server/analytics/tables");
      const { totals } = await import("@/server/analytics/model");
      const { units } = await loadAnalytics(db);
      const r = { from: range.from, to: range.to };
      const none = { status: "NONE" as const, score: null, fields: [], problems: [] };
      const table = { ...analyticsTable("trend", units, { range: r, grain: "month", costsByOrderDate: false, subtitle: `${range.from} to ${range.to}`, address: () => none }), title: "Monthly sales and delivery charges" };
      const t = totals(units, r);
      const pctText = (v: number | null) => (v === null ? "—" : `${v}%`);
      return {
        table,
        summary: [
          { label: "Net sales", value: inr(t.netSales) },
          { label: "Forward delivery cost", value: inr(t.forwardCost) },
          { label: "Return charges", value: inr(t.returnCharges) },
          { label: "Net realisation", value: inr(t.netRealisation) },
          { label: "Delivery ROI", value: pctText(t.roiPct) },
        ],
      };
    },
  },
  {
    key: "rto",
    title: "RTO / returns",
    description: "Returned shipments with reason, status, condition on arrival and courier.",
    async build(db, range, tz) {
      const { data, error } = await db
        .from("rto_records")
        .select("reason_code, reason, status, initiated_at, received_at, condition, shipment:shipments!inner(awb, order_no, shipment_date, ship_to_city, ship_to_state, payment_type, declared_value, courier:couriers(name))")
        .gte("shipment.shipment_date", startTs(range.from))
        .lt("shipment.shipment_date", endTs(range.to))
        .limit(50_000);
      if (error) throw new Error(error.message);
      const reason = (c: string | null) => RTO_REASONS.find(([v]) => v === c)?.[1] ?? c ?? "";
      const rows = (data ?? []).map((r) => ({
        awb: r.shipment.awb,
        order_no: r.shipment.order_no,
        courier: r.shipment.courier?.name ?? "",
        destination: [r.shipment.ship_to_city, r.shipment.ship_to_state].filter(Boolean).join(", "),
        payment: r.shipment.payment_type,
        value: Number(r.shipment.declared_value ?? 0),
        reason: reason(r.reason_code),
        details: r.reason ?? "",
        status: RTO_STATUS_LABELS[r.status] ?? r.status,
        initiated: day(r.initiated_at, tz),
        received: day(r.received_at, tz),
        condition: r.condition ?? "",
      }));
      const byReason = new Map<string, number>();
      for (const r of rows) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
      const top = [...byReason].sort((a, b) => b[1] - a[1])[0];
      return {
        summary: [
          { label: "Returns", value: String(rows.length) },
          { label: "Value returned", value: inr(rows.reduce((n, r) => n + r.value, 0)) },
          { label: "Top reason", value: top ? `${top[0]} (${top[1]})` : "—" },
          { label: "Received back", value: String(rows.filter((r) => r.received).length) },
        ],
        table: {
          title: "RTO / returns report",
          subtitle: `${range.from} to ${range.to}`,
          rows,
          columns: [
            col("awb", "AWB", { width: 1.3 }),
            col("order_no", "Order"),
            col("courier", "Courier"),
            col("destination", "Destination", { width: 1.3 }),
            col("payment", "Payment", { width: 0.7 }),
            col("value", "Value", { numeric: true }),
            col("reason", "Reason", { width: 1.3 }),
            col("status", "Status"),
            col("initiated", "Initiated"),
            col("received", "Received"),
            col("condition", "Condition"),
          ],
        },
      };
    },
  },
];

export function findReport(key: string): ReportDef | undefined {
  return REPORTS.find((r) => r.key === key);
}

/** Default range: the last 30 days (IST dates), or what the URL says. */
export function parseRange(sp: Record<string, string | string[] | undefined>, now = new Date()): ReportRange {
  const ok = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const monthAgo = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now.getTime() - 29 * DAY));
  const from = ok(sp.from) ? sp.from : monthAgo;
  const to = ok(sp.to) ? sp.to : today;
  return from <= to ? { from, to } : { from: to, to: from };
}
