import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Download } from "lucide-react";
import { Card, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { IndiaTileMap, RankBars, SplitDonut, TrendChart } from "@/components/analytics/charts";
import { fmt, type Formatter } from "@/lib/analytics-format";
import { can } from "@/lib/permissions";
import { NORMALIZED_STATUSES } from "@/lib/couriers/types";
import { carriedBy } from "@/lib/couriers/carrier";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requirePagePermission } from "@/server/auth/session";
import { canSeeCosts, loadAnalytics } from "@/server/analytics/load";
import { parseAnalyticsParams } from "@/server/analytics/filters";
import { change, computeMetrics, FORMULAS, groupMetrics, previousPeriod, previousYear, productBreakdown, type Metrics } from "@/server/analytics/metrics";
import { analyticsTable, columnFormat, MONTH_LABEL, type AnalyticsView } from "@/server/analytics/tables";
import { EstimateCostsButton, RefreshAnalyticsButton } from "./analytics-ui";

export const metadata: Metadata = { title: "Analytics" };

const TABS = [
  ["overview", "Overview", false],
  ["sales", "Sales", false],
  ["shipping", "Shipping costs", true],
  ["returns", "Returns (RTO)", false],
  ["profit", "Profit & ROI", true],
  ["cashflow", "Cash flow", false],
] as const;
type Tab = (typeof TABS)[number][0];

const DAY = 86_400_000;
const NOT_CANCELLED = NORMALIZED_STATUSES.filter((s) => s !== "CANCELLED").join(",");

export default async function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  const user = await requirePagePermission("analytics.read");
  const sp = await searchParams;
  const { range, mode, filters, keep, str } = parseAnalyticsParams(sp);
  const system = supabaseAdmin();
  const { data: app } = await system.from("app_settings").select("sales_can_see_costs").maybeSingle();
  const costs = canSeeCosts(user.role, app?.sales_can_see_costs ?? false);
  const tabs = TABS.filter(([, , needsCosts]) => costs || !needsCosts);
  const tab: Tab = (tabs.map((t) => t[0]) as readonly string[]).includes(str("tab")) ? (str("tab") as Tab) : "overview";
  const prev = previousPeriod(range.from, range.to);
  const yoy = previousYear(range.from, range.to);
  const [data, prevData, yoyData, { data: couriers }, { data: products }] = await Promise.all([
    loadAnalytics(system, filters),
    loadAnalytics(system, { ...filters, ...prev }),
    loadAnalytics(system, { ...filters, ...yoy }),
    system.from("couriers").select("id, name").neq("adapter_key", "mock").order("name"),
    system.from("products").select("sku, name, category").eq("is_demo", false).order("name").limit(2000),
  ]);
  const m = computeMetrics(data.facts, data.external, data.otherCosts, mode);
  const p = computeMetrics(prevData.facts, prevData.external, prevData.otherCosts, mode);
  const courierName = (id: string) => couriers?.find((c) => c.id === id)?.name ?? "Unknown";
  const subtitle = `${range.from} to ${range.to} · values ${mode === "incl" ? "incl." : "excl."} GST`;
  const states = [...new Set(data.facts.map((f) => f.state).filter((s): s is string => Boolean(s)))].sort();
  const categories = [...new Set((products ?? []).map((x) => x.category).filter((c): c is string => Boolean(c)))].sort();

  // Links keep the filters (keep = the active filter params).
  const qs = (extra: Record<string, string>) => `/analytics?${new URLSearchParams({ ...keep, tab, ...extra })}`;
  /** Drill-down to the shipments behind a number (same period and filters). */
  const shipmentsHref = (extra: Record<string, string | null> = {}) => {
    // Same shipments as the numbers: everything except cancelled (unless a status is given).
    const q: Record<string, string> = { from: range.from, to: range.to, status: NOT_CANCELLED };
    if (filters.courierId) q.courier = filters.courierId;
    if (filters.carrier) q.carrier = filters.carrier;
    if (filters.state) q.state = filters.state;
    if (filters.payment) q.payment = filters.payment;
    q.demo = filters.demo ? "only" : "hide";
    if (filters.sku) q.q = filters.sku;
    else if (filters.customer) q.q = filters.customer;
    for (const [k, v] of Object.entries(extra)) if (v) q[k] = v;
    return `/shipments?${new URLSearchParams(q)}`;
  };
  const monthHref = (month: string) => {
    const end = new Date(Date.parse(`${month.slice(0, 7)}-01T00:00:00Z`) + 32 * DAY).toISOString().slice(0, 7);
    const last = new Date(Date.parse(`${end}-01T00:00:00Z`) - DAY).toISOString().slice(0, 10);
    return shipmentsHref({ from: month < range.from ? range.from : month, to: last > range.to ? range.to : last });
  };

  // Monthly series, with the same months a year earlier for year-over-year.
  const monthly = groupMetrics(data.facts, data.external, data.otherCosts, mode, (f) => f.month, (e) => `${e.day.slice(0, 7)}-01`, (k) => k, true).sort((a, b) => a.key.localeCompare(b.key));
  const lastYear = new Map(groupMetrics(yoyData.facts, yoyData.external, yoyData.otherCosts, mode, (f) => f.month, (e) => `${e.day.slice(0, 7)}-01`, (k) => k, true).map((g) => [`${Number(g.key.slice(0, 4)) + 1}${g.key.slice(4)}`, g.metrics]));
  const series = (pick: (x: Metrics) => number | null) => monthly.map((g) => ({ label: MONTH_LABEL(g.key), month: g.key, href: monthHref(g.key), current: pick(g.metrics), lastYear: lastYear.has(g.key) ? pick(lastYear.get(g.key)!) : null }));
  const trendSeries = [
    { key: "current", name: `${range.from.slice(0, 4)}–${range.to.slice(0, 4)}` },
    { key: "lastYear", name: "Same months a year earlier" },
  ];
  const hasYoy = lastYear.size > 0;

  const card = (label: string, key: keyof Metrics, f: Formatter, goodWhenUp: boolean, formula?: string) => ({ label, value: m[key] as number | null, prev: p[key] as number | null, f, goodWhenUp, formula: formula ?? FORMULAS[key as string] });
  const tablesFor = (views: AnalyticsView[]) => views.map((v) => ({ view: v, table: analyticsTable(v, data, { mode, costs, courierName, subtitle }) }));
  const exportHref = (view: AnalyticsView, format: string) => `/api/exports/analytics?${new URLSearchParams({ ...keep, view, format })}`;

  const top = (rows: { label: string; metrics: Metrics; key: string }[], pick: (x: Metrics) => number, n = 10, href?: (k: string) => string | null) =>
    rows
      .map((r) => ({ name: r.label, value: pick(r.metrics), href: href ? href(r.key) : null }))
      .filter((r) => r.value)
      .sort((a, b) => b.value - a.value)
      .slice(0, n);
  const byCourier = groupMetrics(data.facts, [], [], mode, (f) => f.payerId, null, (k) => (k === "—" ? "No courier" : courierName(k)));
  // Who carried it (Delhivery parcels booked through Shipway count for Delhivery).
  const byCarrier = groupMetrics(data.facts, [], [], mode, (f) => carriedBy(f.carrierName, f.courierId ? courierName(f.courierId) : null), null, (k) => (k === "—" ? "No courier" : k));
  const carriers = [...new Set([...data.facts.map((f) => carriedBy(f.carrierName, f.courierId ? courierName(f.courierId) : null)), filters.carrier].filter((c): c is string => Boolean(c)))].sort();
  const byState = groupMetrics(data.facts, data.external, [], mode, (f) => f.state, (e) => e.state);
  const byCustomer = groupMetrics(data.facts, data.external, [], mode, (f) => f.customer, (e) => e.customer);
  const byCity = groupMetrics(data.facts, data.external, [], mode, (f) => f.city, (e) => e.city);
  const prods = productBreakdown(data.items, data.facts, data.external, mode);
  const isAdmin = can(user.role, "settings.manage");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description={`Sales${costs ? ", shipping spend, returns, profit and ROI" : " and returns"}, from the shipments in the app${costs ? ", courier charges, remittances and the costs you enter" : ""}. ${subtitle}.`}
        actions={
          isAdmin ? (
            <div className="flex flex-wrap items-start gap-2">
              <Link href="/analytics/import" className={buttonClasses.secondary}>
                Import charges / sales
              </Link>
              <RefreshAnalyticsButton />
            </div>
          ) : null
        }
      />

      <form className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm sm:grid-cols-4 lg:grid-cols-6">
        <input type="hidden" name="tab" value={tab} />
        <label className="text-xs text-slate-500">
          Period
          <select name="preset" defaultValue={range.preset} className={inputClasses}>
            <option value="this_month">This month</option>
            <option value="last_month">Last month</option>
            <option value="quarter">This quarter</option>
            <option value="fy">This financial year (Apr–Mar)</option>
            <option value="last_fy">Last financial year</option>
            <option value="custom">Custom dates</option>
          </select>
        </label>
        <label className="text-xs text-slate-500">
          From (custom)
          <input type="date" name="from" defaultValue={range.from} className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          To (custom)
          <input type="date" name="to" defaultValue={range.to} className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          Courier
          <select name="courier" defaultValue={filters.courierId ?? ""} className={inputClasses}>
            <option value="">All couriers</option>
            {(couriers ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Carried by
          <select name="carrier" defaultValue={filters.carrier ?? ""} className={inputClasses}>
            <option value="">All carriers</option>
            {carriers.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Category
          <select name="category" defaultValue={filters.category ?? ""} className={inputClasses}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Product
          <select name="sku" defaultValue={filters.sku ?? ""} className={inputClasses}>
            <option value="">All products</option>
            {(products ?? []).map((x) => (
              <option key={x.sku} value={x.sku}>
                {x.name} ({x.sku})
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          State
          <select name="state" defaultValue={filters.state ?? ""} className={inputClasses}>
            <option value="">All states</option>
            {states.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Customer
          <input name="customer" defaultValue={filters.customer ?? ""} placeholder="Exact name" className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          Payment
          <select name="payment" defaultValue={filters.payment ?? ""} className={inputClasses}>
            <option value="">Prepaid and COD</option>
            <option value="PREPAID">Prepaid</option>
            <option value="COD">COD</option>
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Values
          <select name="gst" defaultValue={mode} className={inputClasses}>
            <option value="incl">Incl. GST</option>
            <option value="excl">Excl. GST</option>
          </select>
        </label>
        <label className="flex items-end gap-2 pb-2 text-xs text-slate-600">
          <input type="checkbox" name="demo" value="1" defaultChecked={filters.demo} className="size-4 accent-brand" /> Demo data
        </label>
        <div className="flex items-end gap-2">
          <button className={buttonClasses.primary}>Apply</button>
          <Link href="/analytics" className="pb-2 text-xs text-slate-500 underline">
            Reset
          </Link>
        </div>
      </form>

      <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 text-sm">
        {tabs.map(([k, label]) => (
          <Link key={k} href={qs({ tab: k })} className={clsx("-mb-px whitespace-nowrap border-b-2 px-3 py-2 font-medium", tab === k ? "border-brand text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800")}>
            {label}
          </Link>
        ))}
      </nav>

      {tab === "overview" ? (
        <>
          <Cards
            items={[
              card("Booked sales", "bookedSales", "inr", true),
              card("Delivered sales", "deliveredSales", "inr", true),
              card("Orders", "orders", "int", true),
              card("Avg order value", "aov", "inr", true),
              card("RTO %", "rtoPct", "pct", false),
              ...(costs ? [card("Shipping spend", "shippingSpend", "inr", false), card("Shipping % of sales", "shippingPctOfSales", "pct", false), card("Net profit", "netProfit", "inr", true), card("Margin", "marginPct", "pct", true), card("ROI", "roiPct", "pct", true)] : []),
            ]}
          />
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Monthly sales (booked)">
              <TrendChart data={series((x) => x.bookedSales)} series={hasYoy ? trendSeries : trendSeries.slice(0, 1)} format="inr" ariaLabel="Booked sales per month" />
              <p className="text-xs text-slate-500">Click a month to see its shipments.</p>
            </Card>
            {costs ? (
              <Card title="Monthly net profit">
                <TrendChart data={series((x) => x.netProfit)} series={hasYoy ? trendSeries : trendSeries.slice(0, 1)} format="inr" ariaLabel="Net profit per month" />
              </Card>
            ) : (
              <Card title="Monthly orders">
                <TrendChart data={series((x) => x.orders)} series={hasYoy ? trendSeries : trendSeries.slice(0, 1)} format="int" ariaLabel="Orders per month" />
              </Card>
            )}
          </div>
          {costs ? <DataQuality m={m} isAdmin={isAdmin} /> : null}
          <Tables tables={tablesFor(["monthly"])} exportHref={exportHref} rowHref={(view, key) => (view === "monthly" && key !== "total" ? monthHref(key) : null)} />
        </>
      ) : null}

      {tab === "sales" ? (
        <>
          <Cards items={[card("Booked sales", "bookedSales", "inr", true), card("Delivered sales", "deliveredSales", "inr", true), card("Orders", "orders", "int", true), card("Units sold", "units", "int", true), card("Avg order value", "aov", "inr", true), card("Imported sales", "externalSales", "inr", true, "Sales imported from a CSV (not shipped through these couriers).")]} />
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Month over month: booked sales">
              <TrendChart data={series((x) => x.bookedSales)} series={trendSeries.slice(0, 1)} format="inr" ariaLabel="Booked sales per month" />
            </Card>
            <Card title="Year over year: delivered sales">
              <TrendChart data={series((x) => x.deliveredSales)} series={trendSeries} format="inr" ariaLabel="Delivered sales per month, this period and a year earlier" />
              {!hasYoy ? <p className="text-xs text-slate-500">No sales in the same months a year earlier.</p> : null}
            </Card>
            <Card title="Prepaid vs COD (booked sales)">
              <SplitDonut parts={[{ name: "Prepaid", value: m.prepaidSales }, { name: "COD", value: m.codSales }]} format="inr" ariaLabel="Prepaid and COD share of booked sales" />
            </Card>
            <Card title="Sales by state">
              <IndiaTileMap values={byState.map((g) => ({ state: g.key, value: g.metrics.bookedSales, href: shipmentsHref({ state: g.key }) }))} format="inr" label="Booked sales" />
            </Card>
            <Card title="Top products (sales)">
              <RankBars data={prods.sort((a, b) => b.sales - a.sales).slice(0, 10).map((x) => ({ name: x.name, detail: x.sku, value: x.sales, href: qs({ sku: x.sku }) }))} format="inr" ariaLabel="Top products by sales" />
            </Card>
            <Card title="Top customers (sales)">
              <RankBars data={top(byCustomer, (x) => x.bookedSales, 10, (k) => qs({ customer: k }))} format="inr" ariaLabel="Top customers by sales" />
            </Card>
            <Card title="Top cities (sales)">
              <RankBars data={top(byCity, (x) => x.bookedSales)} format="inr" ariaLabel="Top cities by sales" />
            </Card>
            <Card title="Delivered vs booked">
              <SplitDonut parts={[{ name: "Delivered (realised)", value: m.deliveredSales - m.externalSales }, { name: "Not delivered (in transit, RTO, lost)", value: Math.max(0, m.bookedSales - m.deliveredSales) }]} format="inr" ariaLabel="Delivered share of booked sales" />
              <p className="mt-2 text-xs text-slate-500">Cancelled shipments are excluded from both.</p>
            </Card>
          </div>
          <Tables tables={tablesFor(["products", "categories", "customers", "states"])} exportHref={exportHref} rowHref={(view, key) => (view === "states" ? shipmentsHref({ state: key }) : view === "products" ? qs({ sku: key }) : view === "categories" ? qs({ category: key }) : null)} />
        </>
      ) : null}

      {tab === "shipping" && costs ? (
        <>
          <Cards items={[card("Shipping spend", "shippingSpend", "inr", false), card("Cost per order", "costPerOrder", "inr", false), card("Cost per kg", "costPerKg", "inr", false), card("Shipping % of sales", "shippingPctOfSales", "pct", false), card("Weight discrepancy charges", "weightDiscrepancy", "inr", false, "Extra charges for weight differences, from courier charges reports."), card("Extra paid vs cheapest quote", "savings", "inr", false)]} />
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Shipping spend per month">
              <TrendChart data={series((x) => x.shippingSpend)} series={hasYoy ? trendSeries : trendSeries.slice(0, 1)} format="inr" ariaLabel="Shipping spend per month" />
            </Card>
            <Card title="Shipping cost as % of sales">
              <TrendChart data={series((x) => x.shippingPctOfSales)} series={trendSeries.slice(0, 1)} format="pct" ariaLabel="Shipping cost as percent of sales per month" />
            </Card>
            <Card title="Spend by courier (who you pay)">
              <RankBars data={top(byCourier, (x) => x.shippingSpend, 10, (k) => qs({ courier: k }))} format="inr" ariaLabel="Shipping spend by courier" />
            </Card>
            <Card title="Cost per order by carrier">
              <RankBars data={top(byCarrier, (x) => x.costPerOrder ?? 0, 10, (k) => (k === "—" ? null : qs({ carrier: k })))} format="inr" ariaLabel="Cost per order by carrier" />
            </Card>
          </div>
          <Card title="Savings view">
            <p className="text-sm text-slate-700">
              {m.savingsOrders ? (
                <>
                  On {m.savingsOrders} parcel{m.savingsOrders === 1 ? "" : "s"} booked in Send a Parcel you paid <strong>{fmt(m.savings, "inr")}</strong> more than the cheapest quote available at the time (for speed or a preferred courier).
                </>
              ) : (
                "Shown for parcels booked in Send a Parcel, which records the cheapest quote available at booking. None in this period."
              )}
            </p>
          </Card>
          <Tables tables={tablesFor(["couriers", "carriers"])} exportHref={exportHref} rowHref={(view, key) => (key === "—" ? null : view === "carriers" ? qs({ carrier: key }) : qs({ courier: key }))} />
        </>
      ) : null}

      {tab === "returns" ? (
        <>
          <Cards items={[card("RTO shipments", "rtoCount", "int", false), card("RTO %", "rtoPct", "pct", false), ...(costs ? [card("Cost of returns", "returnCost", "inr", false)] : []), card("Lost / damaged", "lostDamagedCount", "int", false, "Shipments with status Lost or Damaged."), ...(costs ? [card("Lost / damaged value", "lostDamagedValue", "inr", false, "Product cost of lost / damaged shipments (order value excl. GST when the cost is unknown).")] : [])]} />
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="RTO % per month">
              <TrendChart data={series((x) => x.rtoPct)} series={hasYoy ? trendSeries : trendSeries.slice(0, 1)} format="pct" ariaLabel="RTO percent per month" />
            </Card>
            <Card title="RTO % by state">
              <IndiaTileMap values={byState.filter((g) => g.metrics.rtoPct !== null).map((g) => ({ state: g.key, value: g.metrics.rtoPct ?? 0, href: shipmentsHref({ state: g.key, status: "RTO_INITIATED,RTO_DELIVERED" }) }))} format="pct" label="RTO %" />
            </Card>
            <Card title="RTO % by carrier">
              <RankBars data={top(byCarrier, (x) => x.rtoPct ?? 0, 10, (k) => (k === "—" ? null : qs({ carrier: k })))} format="pct" ariaLabel="RTO percent by carrier" />
            </Card>
            <Card title="COD vs prepaid RTO %">
              <RankBars data={groupMetrics(data.facts, [], [], mode, (f) => f.paymentType, null, (k) => (k === "COD" ? "COD" : "Prepaid")).map((g) => ({ name: g.label, value: g.metrics.rtoPct ?? 0 }))} format="pct" ariaLabel="RTO percent for COD and prepaid" />
            </Card>
          </div>
          <Tables tables={tablesFor(["rto_reasons", "pins", "products", "customers"])} exportHref={exportHref} rowHref={(view, key) => (view === "pins" ? shipmentsHref({ q: key }) : null)} />
        </>
      ) : null}

      {tab === "profit" && costs ? (
        <>
          <Cards items={[card("Delivered sales", "deliveredSales", "inr", true), card("Product cost", "productCost", "inr", false, "Cost price × quantity of delivered shipments (Settings → Products), plus imported sales' cost."), card("Gross profit", "grossProfit", "inr", true), card("Other costs", "otherCosts", "inr", false, "Settings → Costs, for the months in this period (not split by courier, product or region)."), card("Net profit", "netProfit", "inr", true), card("Margin", "marginPct", "pct", true), card("ROI", "roiPct", "pct", true), card("Profit per order", "profitPerOrder", "inr", true)]} />
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Net profit per month">
              <TrendChart data={series((x) => x.netProfit)} series={hasYoy ? trendSeries : trendSeries.slice(0, 1)} format="inr" ariaLabel="Net profit per month" />
            </Card>
            <Card title="ROI % per month">
              <TrendChart data={series((x) => x.roiPct)} series={trendSeries.slice(0, 1)} format="pct" ariaLabel="ROI percent per month" />
            </Card>
            <Card title="Contribution by product (delivered sales − product cost)">
              <RankBars data={prods.filter((x) => x.contribution !== null).sort((a, b) => b.contribution! - a.contribution!).slice(0, 10).map((x) => ({ name: x.name, detail: x.sku, value: x.contribution!, href: qs({ sku: x.sku }) }))} format="inr" ariaLabel="Contribution by product" />
              {prods.some((x) => x.contribution === null) ? <p className="text-xs text-slate-500">{prods.filter((x) => x.contribution === null).length} product(s) have no cost price yet: add it in Settings → Products.</p> : null}
            </Card>
            <Card title="Losing money">
              <LossList
                items={[
                  ...prods.filter((x) => (x.contribution ?? 0) < 0).map((x) => ({ name: `Product: ${x.name}`, value: x.contribution! })),
                  ...byState.filter((g) => g.metrics.grossProfit < 0).map((g) => ({ name: `State: ${g.label}`, value: g.metrics.grossProfit })),
                  ...byCourier.filter((g) => g.metrics.grossProfit < 0).map((g) => ({ name: `Courier: ${g.label}`, value: g.metrics.grossProfit })),
                ]}
              />
            </Card>
          </div>
          <Tables tables={tablesFor(["monthly", "couriers", "states", "customers", "products"])} exportHref={exportHref} rowHref={(view, key) => (view === "monthly" && key !== "total" ? monthHref(key) : view === "couriers" ? qs({ courier: key }) : view === "states" ? qs({ state: key }) : null)} />
        </>
      ) : null}

      {tab === "cashflow" ? (
        <Tables tables={tablesFor(["cashflow"])} exportHref={exportHref} rowHref={(_, key) => monthHref(key)} intro="COD collected (by delivery month), remitted to you (by remittance month) and still pending; and what you spent on couriers. Remittances come from the uploaded remittance reports (COD & Remittance)." />
      ) : null}
    </div>
  );
}

function Cards({ items }: { items: { label: string; value: number | null; prev: number | null; f: Formatter; goodWhenUp: boolean; formula?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {items.map((c) => {
        const ch = change(c.value, c.prev);
        const good = ch === null ? null : c.goodWhenUp ? ch >= 0 : ch <= 0;
        return (
          <div key={c.label} className="group relative rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="flex items-center gap-1 text-xs font-medium text-slate-500">
              {c.label}
              {c.formula ? (
                <span tabIndex={0} aria-label={`How it's calculated: ${c.formula}`} title={c.formula} className="cursor-help rounded-full border border-slate-300 px-1 text-[10px] leading-4 text-slate-500">
                  i
                </span>
              ) : null}
            </p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{fmt(c.value, c.f)}</p>
            <p className={clsx("mt-0.5 text-xs tabular-nums", good === null ? "text-slate-400" : good ? "text-green-700" : "text-red-700")}>
              {ch === null ? "no comparison" : `${ch >= 0 ? "▲" : "▼"} ${Math.abs(ch)}% vs previous period`}
            </p>
            {c.formula ? <div className="pointer-events-none absolute left-2 right-2 top-full z-20 mt-1 hidden rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-700 shadow-lg group-focus-within:block group-hover:block">{c.formula}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

function DataQuality({ m, isAdmin }: { m: Metrics; isAdmin: boolean }) {
  const gaps = [
    m.shipmentsWithoutCost ? `${m.shipmentsWithoutCost} shipment(s) have no shipping cost yet.` : null,
    m.shipmentsWithEstimatedCost ? `${m.shipmentsWithEstimatedCost} shipment(s) use an estimated shipping cost (today's courier rates); upload the courier's charges report for actual figures.` : null,
    m.deliveredWithoutProductCost ? `${m.deliveredWithoutProductCost} delivered shipment(s) contain products without a cost price (counted as ₹0): add them in Settings → Products.` : null,
  ].filter(Boolean);
  if (!gaps.length) return null;
  return (
    <Card title="Data gaps (they affect costs and profit)">
      <ul className="list-disc space-y-1 pl-5 text-sm text-amber-900">
        {gaps.map((g) => (
          <li key={g}>{g}</li>
        ))}
      </ul>
      {isAdmin ? (
        <div className="mt-3 flex flex-wrap items-start gap-3 text-sm">
          <Link href="/settings/products" className="text-brand underline">
            Settings → Products
          </Link>
          <Link href="/settings/costs" className="text-brand underline">
            Settings → Costs
          </Link>
          <Link href="/analytics/import" className="text-brand underline">
            Upload courier charges
          </Link>
          {m.shipmentsWithoutCost ? <EstimateCostsButton /> : null}
        </div>
      ) : null}
    </Card>
  );
}

function LossList({ items }: { items: { name: string; value: number }[] }) {
  if (!items.length) return <p className="text-sm text-slate-600">Nothing is losing money for these filters.</p>;
  return (
    <ul className="space-y-1 text-sm">
      {items
        .sort((a, b) => a.value - b.value)
        .slice(0, 15)
        .map((i) => (
          <li key={i.name} className="flex justify-between gap-3">
            <span>{i.name}</span>
            <span className="font-medium tabular-nums text-red-700">{fmt(i.value, "inr")}</span>
          </li>
        ))}
    </ul>
  );
}

function Tables({ tables, exportHref, rowHref, intro }: { tables: { view: AnalyticsView; table: ReturnType<typeof analyticsTable> }[]; exportHref: (v: AnalyticsView, f: string) => string; rowHref: (view: AnalyticsView, key: string) => string | null; intro?: string }) {
  return (
    <>
      {tables.map(({ view, table }) => (
        <Card
          key={view}
          title={table.title}
          actions={
            <span className="inline-flex items-center gap-2 text-xs text-slate-600">
              <Download className="size-3.5" aria-hidden /> Export:
              {(["xlsx", "csv", "pdf"] as const).map((f) => (
                <a key={f} href={exportHref(view, f)} className="text-brand hover:underline">
                  {f === "xlsx" ? "Excel" : f.toUpperCase()}
                </a>
              ))}
            </span>
          }
        >
          {intro ? <p className="mb-3 text-sm text-slate-600">{intro}</p> : null}
          {table.rows.length ? (
            <div className="max-h-[28rem] overflow-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="sticky top-0 bg-white text-xs text-slate-500">
                  <tr>
                    {table.columns.map((c) => (
                      <th key={c.key} className={clsx("py-2 pr-4", c.numeric && "text-right")}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {table.rows.slice(0, 200).map((r, i) => {
                    const href = r.key ? rowHref(view, String(r.key)) : null;
                    return (
                      <tr key={i} className={clsx(r.key === "total" && "font-semibold")}>
                        {table.columns.map((c, j) => {
                          const v = c.value(r);
                          const text = typeof v === "number" ? fmt(v, columnFormat(c.key)) : (v ?? "—");
                          return (
                            <td key={c.key} className={clsx("py-1.5 pr-4", c.numeric && "text-right tabular-nums", typeof v === "number" && v < 0 && "text-red-700")}>
                              {j === 0 && href ? (
                                <Link href={href} className="text-brand-700 hover:underline">
                                  {String(text)}
                                </Link>
                              ) : (
                                String(text)
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {table.rows.length > 200 ? <p className="mt-2 text-xs text-slate-500">Showing 200 of {table.rows.length} rows: export for all.</p> : null}
            </div>
          ) : (
            <p className="text-sm text-slate-500">No data for these filters.</p>
          )}
        </Card>
      ))}
    </>
  );
}
