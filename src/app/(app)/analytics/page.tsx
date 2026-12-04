import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Download } from "lucide-react";
import { Card, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { SplitDonut, TrendChart } from "@/components/analytics/charts";
import { fmt, type Formatter } from "@/lib/analytics-format";
import { can } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requirePagePermission } from "@/server/auth/session";
import { canSeeCosts, loadOrderRows } from "@/server/analytics/load";
import { parseAnalyticsParams, PRESETS, STATUS_OPTIONS } from "@/server/analytics/filters";
import { change, costParts, FORMULAS, groupBy, insights, periodKey, periodLabel, previousPeriod, summarise, type Summary } from "@/server/analytics/delivery";
import { analyticsTable, columnFormat, orderRecord, type AnalyticsView } from "@/server/analytics/tables";
import { EstimateCostsButton, RefreshAnalyticsButton } from "./analytics-ui";
import { OrdersTable, type OrderTableColumn } from "./orders-table";

export const metadata: Metadata = { title: "Analytics" };

/** Order-level columns on screen (the export has more: AWB, PIN, weight, discount, GST collected, final value…). */
const ORDER_SCREEN_COLUMNS: OrderTableColumn[] = [
  { key: "order", label: "Order", format: "text" },
  { key: "date", label: "Date", format: "text" },
  { key: "customer", label: "Customer", format: "text" },
  { key: "courier", label: "Courier", format: "text" },
  { key: "payment", label: "Payment", format: "text" },
  { key: "status", label: "Status", format: "text" },
  { key: "selling", label: "Selling price", format: "inr" },
  { key: "shipping", label: "Shipping charged", format: "inr" },
  { key: "freight", label: "Freight", format: "inr" },
  { key: "cod", label: "COD charge", format: "inr" },
  { key: "rto_freight", label: "RTO freight", format: "inr" },
  { key: "reverse", label: "Reverse freight", format: "inr" },
  { key: "other", label: "Other", format: "inr" },
  { key: "courier_gst", label: "GST on courier", format: "inr" },
  { key: "gateway", label: "Gateway fee", format: "inr" },
  { key: "shopify", label: "Shopify fee", format: "inr" },
  { key: "fees_gst", label: "GST on fees", format: "inr" },
  { key: "selling_charges", label: "Total charges", format: "inr" },
  { key: "net", label: "Net realisation", format: "inr" },
  { key: "roi", label: "ROI %", format: "pct" },
  { key: "basis", label: "Charges", format: "text" },
];

export default async function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  const user = await requirePagePermission("analytics.read");
  const sp = await searchParams;
  const { range, filters, status, grain, keep } = parseAnalyticsParams(sp);
  const system = supabaseAdmin();
  const { data: app } = await system.from("app_settings").select("sales_can_see_costs").maybeSingle();
  const isAdmin = can(user.role, "settings.manage");

  if (!canSeeCosts(user.role, app?.sales_can_see_costs ?? false)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Analytics" description="Delivery and selling-charge analysis." />
        <Card title="Not available for your role">
          <p className="text-sm text-slate-600">Analytics shows delivery and selling charges per order. An administrator can allow Sales users to see it in Settings → Analytics.</p>
        </Card>
      </div>
    );
  }

  const prev = previousPeriod(range.from, range.to);
  const [{ rows, settings }, { rows: prevRows }, { data: couriers }] = await Promise.all([
    loadOrderRows(system, filters, status),
    loadOrderRows(system, { ...filters, ...prev }, status),
    system.from("couriers").select("id, name").neq("adapter_key", "mock").order("name"),
  ]);
  const s = summarise(rows);
  const p = summarise(prevRows);
  const subtitle = `${range.from} to ${range.to}`;
  const states = [...new Set([...rows.map((r) => r.state).filter((x): x is string => Boolean(x)), filters.state].filter((x): x is string => Boolean(x)))].sort();
  const exportHref = (view: AnalyticsView | "all", format: string) => `/api/exports/analytics?${new URLSearchParams({ ...keep, view, format })}`;
  const qs = (extra: Record<string, string>) => `/analytics?${new URLSearchParams({ ...keep, ...extra })}`;

  const card = (label: string, key: keyof Summary, f: Formatter, goodWhenUp: boolean, formula?: string) => ({ label, value: s[key] as number | null, prev: p[key] as number | null, f, goodWhenUp, formula });
  const trend = groupBy(rows, (r) => periodKey(r.day, grain))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((g) => ({ label: periodLabel(g.key, grain), sales: g.summary.sales, cost: g.summary.totalDeliveryCost, roi: g.summary.roiPct }));
  const pay = Object.fromEntries(groupBy(rows, (r) => r.paymentType).map((g) => [g.key, g.summary])) as Partial<Record<"COD" | "PREPAID", Summary>>;
  const codDiff = pay.COD?.sellingChargesPerOrder != null && pay.PREPAID?.sellingChargesPerOrder != null ? Math.round((pay.COD.sellingChargesPerOrder - pay.PREPAID.sellingChargesPerOrder) * 100) / 100 : null;
  const tip = insights(rows, settings.alertPercent);
  const tables = (views: AnalyticsView[]) => views.map((v) => ({ view: v, table: analyticsTable(v, rows, { subtitle, grain }) }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description={`Delivery and selling charges per order: what couriers, payment gateways and Shopify cost you against what you sell. ${subtitle}.`}
        actions={
          <div className="flex flex-wrap items-start gap-2">
            <a href={exportHref("all", "xlsx")} className={buttonClasses.secondary}>
              <Download className="mr-1.5 size-4" aria-hidden /> Export this view (Excel)
            </a>
            {isAdmin ? (
              <>
                <Link href="/analytics/import" className={buttonClasses.secondary}>
                  Import courier charges
                </Link>
                <RefreshAnalyticsButton />
              </>
            ) : null}
          </div>
        }
      />

      <form className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm sm:grid-cols-4 lg:grid-cols-5">
        <label className="text-xs text-slate-500">
          Period
          <select name="preset" defaultValue={range.preset} className={inputClasses}>
            {PRESETS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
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
          Payment
          <select name="payment" defaultValue={filters.payment ?? ""} className={inputClasses}>
            <option value="">Prepaid and COD</option>
            <option value="PREPAID">Prepaid</option>
            <option value="COD">COD</option>
          </select>
        </label>
        <label className="text-xs text-slate-500">
          State
          <select name="state" defaultValue={filters.state ?? ""} className={inputClasses}>
            <option value="">All states</option>
            {states.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Order status
          <select name="status" defaultValue={status ?? ""} className={inputClasses}>
            <option value="">All (except cancelled)</option>
            {STATUS_OPTIONS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Charts by
          <select name="grain" defaultValue={grain} className={inputClasses}>
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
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

      <Cards
        items={[
          card("Total orders", "orders", "int", true, FORMULAS.orders),
          card("Delivered", "delivered", "int", true, FORMULAS.delivered),
          card("RTO", "rto", "int", false, FORMULAS.rto),
          card("Total sales", "sales", "inr", true, FORMULAS.sales),
          card("Total delivery cost", "totalDeliveryCost", "inr", false, FORMULAS.totalDeliveryCost),
          card("Total selling charges", "totalSellingCharges", "inr", false, FORMULAS.totalSellingCharges),
          card("Net realisation", "netRealisation", "inr", true, FORMULAS.netRealisation),
          card("Delivery cost %", "deliveryCostPct", "pct", false, FORMULAS.deliveryCostPct),
          card("Delivery ROI %", "roiPct", "pct", true, FORMULAS.roiPct),
          card("RTO loss", "rtoLoss", "inr", false, FORMULAS.rtoLoss),
        ]}
      />
      <Cards
        small
        items={[
          card("Shipping recovery %", "shippingRecoveryPct", "pct", true, FORMULAS.shippingRecoveryPct),
          card("Avg cost per order", "costPerOrder", "inr", false, FORMULAS.costPerOrder),
          card("Avg cost per delivered order", "costPerDelivered", "inr", false, FORMULAS.costPerDelivered),
          card("Avg cost per kg", "costPerKg", "inr", false, FORMULAS.costPerKg),
          { label: "COD vs prepaid, per order", value: codDiff, prev: null, f: "inr", goodWhenUp: false, formula: FORMULAS.codVsPrepaid },
        ]}
      />

      <DataNotes s={s} isAdmin={isAdmin} fees={settings.gatewayFeePercent + settings.gatewayFixedFee + settings.shopifyFeePercent > 0} />

      <Card title="Alerts and insights">
        <div className="grid gap-4 text-sm md:grid-cols-3">
          <div>
            <h3 className="font-medium text-slate-900">Delivery cost above {fmt(settings.alertPercent, "pct")} of the selling price</h3>
            {tip.overLimitCount ? (
              <>
                <p className="mt-1 text-xs text-slate-500">
                  {tip.overLimitCount} order{tip.overLimitCount === 1 ? "" : "s"}
                  {tip.overLimitCount > tip.overLimit.length ? `; the ${tip.overLimit.length} highest:` : ":"}
                </p>
                <ul className="mt-1 max-h-48 space-y-0.5 overflow-auto">
                  {tip.overLimit.map((r) => (
                    <li key={r.shipmentId} className="flex justify-between gap-3">
                      <Link href={`/shipments/${r.shipmentId}`} className="truncate text-brand-700 hover:underline">
                        {r.orderNo ?? r.awb ?? "—"} <span className="text-slate-500">· {fmt(r.sellingPrice, "inr")}</span>
                      </Link>
                      <span className="shrink-0 font-medium tabular-nums text-red-700">{fmt(r.deliveryCostPct, "pct")}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-1 text-slate-600">None in this view.</p>
            )}
          </div>
          <div>
            <h3 className="font-medium text-slate-900">Highest RTO loss by courier</h3>
            {tip.rtoLossByCourier.length ? (
              <ul className="mt-1 space-y-0.5">
                {tip.rtoLossByCourier.map((c) => (
                  <li key={c.name} className="flex justify-between gap-3">
                    <span>{c.name}</span>
                    <span className="font-medium tabular-nums text-red-700">{fmt(c.value, "inr")}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-slate-600">No RTO loss in this view.</p>
            )}
          </div>
          <div>
            <h3 className="font-medium text-slate-900">States with the lowest Delivery ROI</h3>
            {tip.lowestRoiStates.length ? (
              <ul className="mt-1 space-y-0.5">
                {tip.lowestRoiStates.map((x) => (
                  <li key={x.name} className="flex justify-between gap-3">
                    <Link href={qs({ state: x.name })} className="text-brand-700 hover:underline">
                      {x.name} <span className="text-slate-500">· {x.orders} orders</span>
                    </Link>
                    <span className={clsx("font-medium tabular-nums", x.value < 0 ? "text-red-700" : "text-slate-900")}>{fmt(x.value, "pct")}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-slate-600">Needs at least 3 orders in a state.</p>
            )}
          </div>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Sales vs delivery cost">
          <TrendChart data={trend} series={[{ key: "sales", name: "Sales" }, { key: "cost", name: "Total delivery cost" }]} format="inr" ariaLabel={`Sales and total delivery cost per ${grain}`} />
        </Card>
        <Card title="Where the charges go">
          <SplitDonut parts={costParts(s)} format="inr" max={7} ariaLabel="Total selling charges split into freight, COD charges, RTO freight, reverse freight, GST, gateway and Shopify fees, and other courier charges" />
        </Card>
        <Card title="Delivery ROI % trend">
          <TrendChart data={trend} series={[{ key: "roi", name: "Delivery ROI %" }]} format="pct" ariaLabel={`Delivery ROI percent per ${grain}`} />
        </Card>
        <Card title="COD vs prepaid">
          <CodVsPrepaid cod={pay.COD} prepaid={pay.PREPAID} diff={codDiff} />
        </Card>
      </div>

      <Tables tables={tables(["couriers", "price_bands", "weight_slabs", "states", "pins"])} exportHref={exportHref} rowHref={(view, key) => (view === "states" && key !== "—" ? qs({ state: key }) : null)} />

      <Card
        title="Orders"
        actions={
          <span className="inline-flex items-center gap-2 text-xs text-slate-600">
            <Download className="size-3.5" aria-hidden /> Export all charge columns:
            <a href={exportHref("orders", "xlsx")} className="text-brand hover:underline">
              Excel
            </a>
            <a href={exportHref("orders", "csv")} className="text-brand hover:underline">
              CSV
            </a>
          </span>
        }
      >
        <OrdersTable rows={rows.map(orderRecord) as Record<string, string | number | null>[]} columns={ORDER_SCREEN_COLUMNS} />
      </Card>
    </div>
  );
}

function Cards({ items, small }: { items: { label: string; value: number | null; prev: number | null; f: Formatter; goodWhenUp: boolean; formula?: string }[]; small?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {items.map((c) => {
        const ch = change(c.value, c.prev);
        const good = ch === null ? null : c.goodWhenUp ? ch >= 0 : ch <= 0;
        return (
          <div key={c.label} className={clsx("group relative rounded-xl border border-slate-200 bg-white shadow-sm", small ? "p-3" : "p-4")}>
            <p className="flex items-center gap-1 text-xs font-medium text-slate-500">
              {c.label}
              {c.formula ? (
                <span tabIndex={0} aria-label={`How it's calculated: ${c.formula}`} title={c.formula} className="cursor-help rounded-full border border-slate-300 px-1 text-[10px] leading-4 text-slate-500">
                  i
                </span>
              ) : null}
            </p>
            <p className={clsx("mt-1 font-semibold tabular-nums", small ? "text-lg" : "text-xl", c.value !== null && c.value < 0 ? "text-red-700" : "text-slate-900")}>{fmt(c.value, c.f)}</p>
            {!small ? (
              <p className={clsx("mt-0.5 text-xs tabular-nums", good === null ? "text-slate-400" : good ? "text-green-700" : "text-red-700")}>
                {ch === null ? "no comparison" : `${ch >= 0 ? "▲" : "▼"} ${Math.abs(ch)}% vs previous period`}
              </p>
            ) : null}
            {c.formula ? <div className="pointer-events-none absolute left-2 right-2 top-full z-20 mt-1 hidden rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-700 shadow-lg group-focus-within:block group-hover:block">{c.formula}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

function CodVsPrepaid({ cod, prepaid, diff }: { cod?: Summary; prepaid?: Summary; diff: number | null }) {
  if (!cod && !prepaid) return <p className="text-sm text-slate-500">No orders for these filters.</p>;
  const lines: [string, (x: Summary) => number | null, Formatter][] = [
    ["Orders", (x) => x.orders, "int"],
    ["Delivery cost per order", (x) => x.costPerOrder, "inr"],
    ["Selling charges per order", (x) => x.sellingChargesPerOrder, "inr"],
    ["RTO %", (x) => x.rtoPct, "pct"],
    ["Delivery ROI %", (x) => x.roiPct, "pct"],
  ];
  return (
    <div>
      <table className="min-w-full text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="py-2 pr-4 font-medium" />
            <th className="py-2 pr-4 text-right font-medium">COD</th>
            <th className="py-2 text-right font-medium">Prepaid</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {lines.map(([label, pick, f]) => (
            <tr key={label}>
              <td className="py-1.5 pr-4 text-slate-700">{label}</td>
              <td className="py-1.5 pr-4 text-right tabular-nums">{fmt(cod ? pick(cod) : null, f)}</td>
              <td className="py-1.5 text-right tabular-nums">{fmt(prepaid ? pick(prepaid) : null, f)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-sm text-slate-700">
        {diff === null ? "Needs both COD and prepaid orders to compare." : diff > 0 ? <>A COD order costs <strong>{fmt(diff, "inr")}</strong> more in charges than a prepaid one.</> : diff < 0 ? <>A COD order costs <strong>{fmt(-diff, "inr")}</strong> less in charges than a prepaid one.</> : "COD and prepaid orders cost the same in charges."}
      </p>
    </div>
  );
}

function DataNotes({ s, isAdmin, fees }: { s: Summary; isAdmin: boolean; fees: boolean }) {
  const notes = [
    s.noCostOrders ? `${s.noCostOrders} order(s) have no courier charges yet (counted as ₹0).` : null,
    s.estimatedOrders ? `${s.estimatedOrders} order(s) use estimated charges: today's courier rates, or RTO freight taken as equal to the forward freight. Upload the courier's charges report for actual billed amounts.` : null,
    !fees ? "Payment gateway and Shopify fees are 0 %: set them in Settings → Analytics." : null,
    s.noGstOrders ? `${s.noGstOrders} Shopify order(s) have no tax recorded in Shopify, so their GST collected is ₹0 and net realisation includes any GST inside the price. To fix it at the source, set up GST in Shopify (Settings → Taxes and duties).` : null,
  ].filter(Boolean);
  if (!notes.length) return null;
  return (
    <Card title="About these numbers">
      <ul className="list-disc space-y-1 pl-5 text-sm text-amber-900">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      {isAdmin ? (
        <div className="mt-3 flex flex-wrap items-start gap-3 text-sm">
          <Link href="/analytics/import" className="text-brand underline">
            Upload courier charges
          </Link>
          <Link href="/settings#analytics" className="text-brand underline">
            Settings → Analytics
          </Link>
          {s.noCostOrders ? <EstimateCostsButton /> : null}
        </div>
      ) : null}
    </Card>
  );
}

function Tables({ tables, exportHref, rowHref }: { tables: { view: AnalyticsView; table: ReturnType<typeof analyticsTable> }[]; exportHref: (v: AnalyticsView, f: string) => string; rowHref: (view: AnalyticsView, key: string) => string | null }) {
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      {tables.map(({ view, table }) => (
        <Card
          key={view}
          title={table.title}
          actions={
            <span className="inline-flex items-center gap-2 text-xs text-slate-600">
              <Download className="size-3.5" aria-hidden /> Export:
              {(["xlsx", "csv"] as const).map((f) => (
                <a key={f} href={exportHref(view, f)} className="text-brand hover:underline">
                  {f === "xlsx" ? "Excel" : "CSV"}
                </a>
              ))}
            </span>
          }
        >
          {table.rows.length ? (
            <div className="max-h-[24rem] overflow-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="sticky top-0 bg-white text-xs text-slate-500">
                  <tr>
                    {table.columns.map((c) => (
                      <th key={c.key} className={clsx("py-2 pr-4 font-medium", c.numeric && "text-right")}>
                        {c.label.replace(" (₹)", "")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {table.rows.slice(0, 100).map((r, i) => {
                    const href = r.key ? rowHref(view, String(r.key)) : null;
                    return (
                      <tr key={i}>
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
              {table.rows.length > 100 ? <p className="mt-2 text-xs text-slate-500">Showing 100 of {table.rows.length} rows: export for all.</p> : null}
            </div>
          ) : (
            <p className="text-sm text-slate-500">No data for these filters.</p>
          )}
        </Card>
      ))}
    </div>
  );
}
