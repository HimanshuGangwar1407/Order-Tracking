import type { Column, Table } from "@/server/exports/formats";
import { carriedBy } from "@/lib/couriers/carrier";
import { cashFlow, computeMetrics, groupMetrics, productBreakdown, type GstMode, type Metrics } from "./metrics";
import type { AnalyticsData } from "./load";

/** The analytics views that can be exported (and that the page shows as tables). */
export const ANALYTICS_VIEWS = ["monthly", "products", "categories", "couriers", "carriers", "states", "customers", "payment", "rto_reasons", "pins", "cashflow"] as const;
export type AnalyticsView = (typeof ANALYTICS_VIEWS)[number];

type Row = Record<string, unknown>;
const col = (key: string, label: string, opts: Partial<Column<Row>> = {}): Column<Row> => ({ key, label, value: (r) => r[key] as string | number | null, ...opts });
const money = (key: string, label: string) => col(key, label, { numeric: true });

export const MONTH_LABEL = (m: string) => new Date(`${m.slice(0, 7)}-15T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });

/** Metric columns for group tables; cost columns only when the user may see costs. */
function metricRow(m: Metrics, costs: boolean): Row {
  const base: Row = { booked: m.bookedSales, delivered: m.deliveredSales, orders: m.orders, units: m.units, aov: m.aov, rto: m.rtoCount, rto_pct: m.rtoPct };
  if (!costs) return base;
  return { ...base, shipping: m.shippingSpend, cost_per_order: m.costPerOrder, ship_pct: m.shippingPctOfSales, return_cost: m.returnCost, product_cost: m.productCost, gross: m.grossProfit, net: m.netProfit, margin: m.marginPct, roi: m.roiPct };
}
function metricColumns(costs: boolean): Column<Row>[] {
  const base = [money("booked", "Booked sales"), money("delivered", "Delivered sales"), col("orders", "Orders", { numeric: true }), col("units", "Units", { numeric: true }), money("aov", "Avg order value"), col("rto", "RTO", { numeric: true }), col("rto_pct", "RTO %", { numeric: true })];
  if (!costs) return base;
  return [...base, money("shipping", "Shipping spend"), money("cost_per_order", "Ship cost / order"), col("ship_pct", "Shipping % of sales", { numeric: true }), money("return_cost", "Return costs"), money("product_cost", "Product cost"), money("gross", "Gross profit"), money("net", "Net profit"), col("margin", "Margin %", { numeric: true }), col("roi", "ROI %", { numeric: true })];
}

/** One view as a table (for the page, CSV / Excel / PDF exports and scheduled emails). */
export function analyticsTable(view: AnalyticsView, data: AnalyticsData, opts: { mode: GstMode; costs: boolean; courierName: (id: string) => string; subtitle: string }): Table<Row> {
  const { facts, items, external, otherCosts } = data;
  const sortDesc = (rows: Row[], k = "booked") => rows.sort((a, b) => Number(b[k] ?? 0) - Number(a[k] ?? 0));
  const group = (by: Parameters<typeof groupMetrics>[4], byExt: Parameters<typeof groupMetrics>[5], label: string, labelOf: (k: string) => string = (k) => k, monthly = false): Table<Row> => ({
    title: `Analytics by ${label}`,
    subtitle: opts.subtitle,
    rows: sortDesc(groupMetrics(facts, external, otherCosts, opts.mode, by, byExt, labelOf, monthly).map((g) => ({ key: g.key, name: g.label, ...metricRow(g.metrics, opts.costs) }))),
    columns: [col("name", label[0]!.toUpperCase() + label.slice(1), { width: 1.6 }), ...metricColumns(opts.costs)],
  });

  switch (view) {
    case "monthly": {
      const t = group((f) => f.month, (e) => `${e.day.slice(0, 7)}-01`, "month", MONTH_LABEL, true);
      t.rows.sort((a, b) => String(a.key).localeCompare(String(b.key)));
      const total = computeMetrics(facts, external, otherCosts, opts.mode);
      t.rows.push({ key: "total", name: "Total", ...metricRow(total, opts.costs) });
      return { ...t, title: "Monthly analytics" };
    }
    case "couriers":
      return group((f) => f.payerId, null, "courier", (k) => (k === "—" ? "No courier" : opts.courierName(k)));
    case "carriers":
      // Who carried the parcel: a Delhivery parcel booked through Shipway counts for Delhivery.
      return group((f) => carriedBy(f.carrierName, f.courierId ? opts.courierName(f.courierId) : null), null, "carrier", (k) => (k === "—" ? "No courier" : k));
    case "states":
      return group((f) => f.state, (e) => e.state, "state");
    case "customers":
      return group((f) => f.customer, (e) => e.customer, "customer");
    case "payment":
      return group((f) => f.paymentType, (e) => e.paymentType ?? "PREPAID", "payment", (k) => (k === "COD" ? "Cash on delivery" : "Prepaid"));
    case "pins": {
      const t = group((f) => f.postalCode, null, "PIN code");
      t.rows = t.rows.filter((r) => Number(r.rto ?? 0) > 0).sort((a, b) => Number(b.rto) - Number(a.rto));
      return { ...t, title: "RTO by PIN code" };
    }
    case "rto_reasons": {
      const counts = new Map<string, number>();
      for (const f of facts) if (f.status === "RTO_INITIATED" || f.status === "RTO_DELIVERED") counts.set(f.rtoReason ?? "Not recorded", (counts.get(f.rtoReason ?? "Not recorded") ?? 0) + 1);
      return { title: "RTO reasons", subtitle: opts.subtitle, rows: [...counts].map(([reason, n]) => ({ reason, count: n })).sort((a, b) => b.count - a.count), columns: [col("reason", "Reason", { width: 2 }), col("count", "RTO shipments", { numeric: true })] };
    }
    case "products":
    case "categories": {
      const rows = productBreakdown(items, facts, external, opts.mode);
      const byCat = view === "categories";
      const merged = new Map<string, Row>();
      for (const r of rows) {
        const k = byCat ? r.category : r.sku;
        const m = merged.get(k) ?? { key: k, name: byCat ? r.category : `${r.name} (${r.sku})`, category: r.category, units: 0, sales: 0, rto_units: 0, cost: 0, contribution: 0, costKnown: true };
        m.units = Number(m.units) + r.units;
        m.sales = Math.round((Number(m.sales) + r.sales) * 100) / 100;
        m.rto_units = Number(m.rto_units) + r.rtoUnits;
        if (r.cost === null) m.costKnown = false;
        else {
          m.cost = Math.round((Number(m.cost) + r.cost) * 100) / 100;
          m.contribution = Math.round((Number(m.contribution) + (r.contribution ?? 0)) * 100) / 100;
        }
        merged.set(k, m);
      }
      const out = [...merged.values()].map((m) => ({ ...m, cost: m.costKnown ? m.cost : null, contribution: m.costKnown ? m.contribution : null }));
      return {
        title: byCat ? "Sales by category" : "Sales by product",
        subtitle: opts.subtitle,
        rows: sortDesc(out, "sales"),
        columns: [
          col("name", byCat ? "Category" : "Product", { width: 2 }),
          ...(byCat ? [] : [col("category", "Category")]),
          col("units", "Units", { numeric: true }),
          money("sales", "Sales"),
          col("rto_units", "Units returned (RTO)", { numeric: true }),
          ...(opts.costs ? [money("cost", "Product cost (delivered)"), money("contribution", "Contribution (delivered sales − cost)")] : []),
        ],
      };
    }
    case "cashflow": {
      const rows = cashFlow(facts).map((r) => ({ name: MONTH_LABEL(r.month), key: r.month, ...r, ...(opts.costs ? {} : { courierSpend: undefined }) }));
      return {
        title: "Cash flow: COD and courier spend",
        subtitle: opts.subtitle,
        rows,
        columns: [col("name", "Month"), money("codCollected", "COD collected"), money("codRemitted", "COD remitted"), money("codPending", "COD pending"), ...(opts.costs ? [money("courierSpend", "Spent on couriers")] : [])],
      };
    }
  }
}

const MONEY_KEYS = new Set(["booked", "delivered", "aov", "shipping", "cost_per_order", "return_cost", "product_cost", "gross", "net", "sales", "cost", "contribution", "codCollected", "codRemitted", "codPending", "courierSpend"]);
const PCT_KEYS = new Set(["rto_pct", "ship_pct", "margin", "roi"]);
/** How a column's numbers are shown. */
export function columnFormat(key: string): "inr" | "pct" | "int" {
  return MONEY_KEYS.has(key) ? "inr" : PCT_KEYS.has(key) ? "pct" : "int";
}
