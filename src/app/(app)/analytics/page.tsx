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
import { ADDRESS_LABEL, isAddressIssue } from "@/server/analytics/address";
import { canSeeCosts } from "@/server/analytics/load";
import { CHANNELS, PRESETS, showFilter, STATUS_OPTIONS, type Show } from "@/server/analytics/filters";
import { change, FORMULAS, periodKeys, periodLabel, periodRange, previousPeriod, totals, type Totals } from "@/server/analytics/model";
import { analyticsTable, columnFormat, orderRecord, type AnalyticsView } from "@/server/analytics/tables";
import { loadView } from "@/server/analytics/view";
import { RefreshAnalyticsButton } from "./analytics-ui";
import { OrdersTable, type AddressDetail, type OrderTableColumn } from "./orders-table";

export const metadata: Metadata = { title: "Analytics" };
export const maxDuration = 60;

const ORDER_SCREEN_COLUMNS: OrderTableColumn[] = [
  { key: "order", label: "Order", format: "text" },
  { key: "channel", label: "Channel", format: "text" },
  { key: "date", label: "Order date", format: "text" },
  { key: "customer", label: "Customer", format: "text" },
  { key: "status", label: "Status", format: "text" },
  { key: "address", label: "Address", format: "text" },
  { key: "couriers", label: "Courier", format: "text" },
  { key: "net_sales", label: "Net sales", format: "inr" },
  { key: "refunds", label: "Refunds", format: "inr" },
  { key: "freight", label: "Freight", format: "inr" },
  { key: "cod", label: "COD charge", format: "inr" },
  { key: "other", label: "Other", format: "inr" },
  { key: "forward_gst", label: "GST", format: "inr" },
  { key: "forward_cost", label: "Forward cost", format: "inr" },
  { key: "rto_charges", label: "RTO charges", format: "inr" },
  { key: "reverse_charges", label: "Reverse pickup", format: "inr" },
  { key: "fees", label: "Fees", format: "inr" },
  { key: "charges", label: "Total charges", format: "inr" },
  { key: "net", label: "Net realisation", format: "inr" },
  { key: "roi", label: "ROI %", format: "pct" },
  { key: "basis", label: "Charges", format: "text" },
  { key: "match", label: "Match", format: "text" },
];

const SHOW_LABEL: Record<Show, string> = { orders: "All orders", fulfilled: "Fulfilled orders", delivered: "Delivered orders", in_transit: "Orders in transit", cancelled: "Cancelled orders", refunds: "Orders with refunds", returns: "Returned orders", rto: "RTO orders", customer_returns: "Customer returns", estimated: "Orders with estimated charges", address: "Orders with address issues", probable: "Probable matches" };

export default async function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  const user = await requirePagePermission("analytics.read");
  const sp = await searchParams;
  const system = supabaseAdmin();
  const { data: app } = await system.from("app_settings").select("sales_can_see_costs").maybeSingle();
  const isAdmin = can(user.role, "settings.manage");
  if (!canSeeCosts(user.role, app?.sales_can_see_costs ?? false)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Analytics" description="Sales and delivery analysis." />
        <Card title="Not available for your role">
          <p className="text-sm text-slate-600">Analytics shows sales, delivery and selling charges per order. An administrator can allow Sales users to see it in Settings → Analytics.</p>
        </Card>
      </div>
    );
  }

  const v = await loadView(system, sp);
  const { range, filters, grain, costsByOrderDate, show, keep, data, filtered, inView, address } = v;
  const t = totals(filtered, range, costsByOrderDate);
  const prev = previousPeriod(range.from, range.to);
  // No comparison when the previous period starts before the first order with data.
  const p = data.dataStart && prev.from >= data.dataStart ? totals(filtered, prev, costsByOrderDate) : null;
  const addressIssues = filtered.filter((u) => !u.cancelled && u.day >= range.from && u.day <= range.to && isAddressIssue(address(u).status)).length;
  const subtitle = `${range.from} to ${range.to}`;
  const opts = { range, grain, costsByOrderDate, subtitle, address };
  const exportHref = (view: AnalyticsView | "all", format: string) => `/api/exports/analytics?${new URLSearchParams({ ...keep, ...(show ? { show } : {}), view, format })}`;
  const qs = (extra: Record<string, string | null>) => {
    const q: Record<string, string> = { ...keep };
    for (const [k, val] of Object.entries(extra)) if (val) q[k] = val;
    else delete q[k];
    return `/analytics?${new URLSearchParams(q)}`;
  };
  const showHref = (s: Show) => `${qs({ show: s })}#orders`;
  const carriers = [...new Set([...data.units.flatMap((u) => u.shipments.map((s) => s.carrier)), filters.carrier].filter((x): x is string => Boolean(x)))].sort();
  const states = [...new Set([...data.units.map((u) => u.state), filters.state].filter((x): x is string => Boolean(x)))].sort();

  const card = (label: string, key: keyof Totals, f: Formatter, goodWhenUp: boolean, formula: string, href?: string, extra?: string) => ({ label, value: t[key] as number | null, prev: p ? (p[key] as number | null) : null, f, goodWhenUp, formula, href, extra });
  const trend = periodKeys(range, grain).map((k) => {
    const x = totals(filtered, periodRange(k, grain, range), costsByOrderDate);
    return { label: periodLabel(k, grain), sales: x.netSales, cost: x.forwardCost, returns: x.returnCharges, roi: x.roiPct };
  });
  const listed = show ? inView.filter(showFilter(show, (u) => address(u).status)) : inView;
  const rows = listed.map((u) => orderRecord(u, opts));
  const addresses: Record<string, AddressDetail> = Object.fromEntries(
    listed.map((u) => {
      const a = address(u);
      return [u.key, { status: a.status, label: ADDRESS_LABEL[a.status], problems: a.problems, fields: a.fields }];
    }),
  );
  const estimatedShare = t.shipments ? Math.round((t.estimatedShipments / t.shipments) * 100) : 0;
  const unmatchedFulfilled = filtered.filter((u) => u.status === "FULFILLED_NO_COURIER" && u.day >= range.from && u.day <= range.to).length;
  const probable = filtered.filter((u) => u.matchStatus === "PROBABLE").length;
  const byChannel = (["WEBSITE", "DIRECT"] as const).map((c) => ({ c, t: totals(filtered.filter((u) => u.channel === c), range, costsByOrderDate) }));
  const tables = (views: AnalyticsView[]) => views.map((view) => ({ view, table: analyticsTable(view, filtered, opts) }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description={`Sales from Shopify (website) and courier shipments (direct / phone orders); delivery charges from the couriers. ${subtitle}.`}
        actions={
          <div className="flex flex-wrap items-start gap-2">
            <a href={exportHref("all", "xlsx")} className={buttonClasses.secondary}>
              <Download className="mr-1.5 size-4" aria-hidden /> Export this view (Excel)
            </a>
            <Link href="/analytics/data-check" className={buttonClasses.secondary}>
              Data check
            </Link>
            {isAdmin ? (
              <>
                <Link href="/analytics/import" className={buttonClasses.secondary}>
                  Upload courier billing
                </Link>
                <Link href="/analytics/sync" className={buttonClasses.secondary}>
                  Rebuild analytics data
                </Link>
                <RefreshAnalyticsButton />
              </>
            ) : null}
          </div>
        }
      />

      <form className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm sm:grid-cols-4 lg:grid-cols-6">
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
          Channel
          <select name="channel" defaultValue={filters.channel ?? ""} className={inputClasses}>
            {CHANNELS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Courier
          <select name="carrier" defaultValue={filters.carrier ?? ""} className={inputClasses}>
            <option value="">All couriers</option>
            {carriers.map((c) => (
              <option key={c}>{c}</option>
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
          <select name="status" defaultValue={filters.status ?? ""} className={inputClasses}>
            <option value="">All</option>
            {STATUS_OPTIONS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Courier costs dated by
          <select name="costdate" defaultValue={costsByOrderDate ? "order" : ""} className={inputClasses}>
            <option value="">Shipment date</option>
            <option value="order">Order date</option>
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
          <input type="checkbox" name="demo" value="1" defaultChecked={v.demo} className="size-4 accent-brand" /> Demo data
        </label>
        <div className="flex items-end gap-2">
          <button className={buttonClasses.primary}>Apply</button>
          <Link href="/analytics" className="pb-2 text-xs text-slate-500 underline">
            Reset
          </Link>
        </div>
      </form>

      <Section title="Sales" note="Website: Shopify, by order date. Direct / phone: courier shipment value. Refunds by refund date.">
        <Cards
          items={[
            card("Total orders", "orders", "int", true, FORMULAS.orders, showHref("orders")),
            card("Gross sales", "grossSales", "inr", true, FORMULAS.grossSales, showHref("orders")),
            card("Discounts", "discounts", "inr", false, FORMULAS.discounts, showHref("orders")),
            card("Net sales", "netSales", "inr", true, FORMULAS.netSales, showHref("orders")),
            card("Refunds", "refunds", "inr", false, FORMULAS.refunds, showHref("refunds")),
            card("Fulfilled orders", "fulfilledOrders", "int", true, FORMULAS.fulfilled, showHref("fulfilled"), `${fmt(t.fulfilledValue, "inr")} value`),
            card("Delivered", "delivered", "int", true, FORMULAS.delivered, showHref("delivered")),
            card("In transit", "inTransit", "int", false, FORMULAS.inTransit, showHref("in_transit")),
            card("Cancelled", "cancelled", "int", false, FORMULAS.cancelled, showHref("cancelled"), `${fmt(t.cancelledValue, "inr")} value`),
            card("Shipping charged", "shippingCharged", "inr", true, FORMULAS.shippingCharged, showHref("orders")),
          ]}
        />
      </Section>

      <Section title="Forward delivery cost" note="Courier charges for delivering orders (returns are below), by shipment date unless set to order date.">
        <Cards
          items={[
            card("Forward freight", "freight", "inr", false, FORMULAS.freight),
            card("COD charges", "codCharges", "inr", false, FORMULAS.codCharges),
            card("Other charges", "otherCharges", "inr", false, FORMULAS.otherCharges),
            card("GST on charges", "forwardGst", "inr", false, FORMULAS.forwardGst),
            card("Total forward delivery cost", "forwardCost", "inr", false, FORMULAS.forwardCost),
            card("Delivery cost % of net sales", "deliveryCostPct", "pct", false, FORMULAS.deliveryCostPct),
            card("Cost per order", "costPerOrder", "inr", false, FORMULAS.costPerOrder),
            card("Cost per delivered order", "costPerDelivered", "inr", false, FORMULAS.costPerDelivered),
          ]}
        />
        {t.estimatedShipments ? (
          <p className="mt-2 text-sm text-orange-700">
            <Link href={showHref("estimated")} className="font-medium underline">
              {t.estimatedShipments} of {t.shipments} shipments ({estimatedShare}%)
            </Link>{" "}
            use estimated charges (today&apos;s courier rates): no courier offers billed charges by API.{" "}
            {isAdmin ? (
              <Link href="/analytics/import" className="underline">
                Upload the courier billing file
              </Link>
            ) : (
              "An administrator can upload the courier billing file"
            )}{" "}
            for actual amounts.
          </p>
        ) : null}
      </Section>

      <Section title="Returns" note="RTO and customer returns, kept apart from forward delivery cost.">
        <Cards
          items={[
            card("Returned orders", "returnedOrders", "int", false, FORMULAS.returnedOrders, showHref("returns"), `${t.rtoOrders} RTO · ${t.customerReturns} customer`),
            card("Returned units", "returnedUnits", "int", false, FORMULAS.returnedUnits, showHref("returns")),
            card("Returned product value", "returnedValue", "inr", false, FORMULAS.returnedValue, showHref("returns")),
            card("RTO charges", "rtoCharges", "inr", false, FORMULAS.rtoCharges, showHref("rto")),
            card("Reverse pickup charges", "reverseCharges", "inr", false, FORMULAS.reverseCharges, showHref("customer_returns")),
            card("Total return delivery charges", "returnCharges", "inr", false, FORMULAS.returnCharges, showHref("returns")),
            card("Forward freight lost on RTO", "forwardLostOnRto", "inr", false, FORMULAS.forwardLostOnRto, showHref("rto")),
            card("Return % (orders)", "returnPctOrders", "pct", false, FORMULAS.returnPctOrders, showHref("returns")),
            card("Return % (value)", "returnPctValue", "pct", false, FORMULAS.returnPctValue, showHref("returns")),
          ]}
        />
      </Section>

      <Section title="Result">
        <Cards
          items={[
            card("Gateway / Shopify fees", "fees", "inr", false, FORMULAS.fees),
            card("Net realisation", "netRealisation", "inr", true, FORMULAS.netRealisation, showHref("orders")),
            card("Delivery ROI %", "roiPct", "pct", true, FORMULAS.roiPct),
            { label: "Address issues", value: addressIssues, prev: null, f: "int", goodWhenUp: false, formula: FORMULAS.addressIssues, href: showHref("address") },
          ]}
        />
      </Section>

      <DataNotes unmatchedFulfilled={unmatchedFulfilled} probable={probable} noCharges={t.noChargeShipments} fees={data.settings.gatewayFeePercent + data.settings.gatewayFixedFee + data.settings.shopifyFeePercent > 0} isAdmin={isAdmin} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Net sales vs delivery cost">
          <TrendChart data={trend} series={[{ key: "sales", name: "Net sales" }, { key: "cost", name: "Forward delivery cost" }, { key: "returns", name: "Return charges" }]} format="inr" ariaLabel={`Net sales, forward delivery cost and return charges per ${grain}`} />
        </Card>
        <Card title="Where the charges go">
          <SplitDonut
            max={7}
            format="inr"
            ariaLabel="Charges split into forward freight, COD charges, other charges, GST, RTO charges, reverse pickup and fees"
            parts={[
              { name: "Forward freight", value: t.freight },
              { name: "COD charges", value: t.codCharges },
              { name: "Other charges", value: t.otherCharges },
              { name: "GST on forward charges", value: t.forwardGst },
              { name: "RTO charges", value: t.rtoCharges },
              { name: "Reverse pickup", value: t.reverseCharges },
              { name: "Gateway / Shopify fees", value: t.fees },
            ]}
          />
        </Card>
        <Card title="Delivery ROI % trend">
          <TrendChart data={trend} series={[{ key: "roi", name: "Delivery ROI %" }]} format="pct" ariaLabel={`Delivery ROI percent per ${grain}`} />
        </Card>
        <Card title="Website vs direct / phone">
          <table className="min-w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium" />
                <th className="py-2 pr-4 text-right font-medium">Website (Shopify)</th>
                <th className="py-2 text-right font-medium">Direct / Phone</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(
                [
                  ["Orders", (x: Totals) => x.orders, "int"],
                  ["Net sales", (x: Totals) => x.netSales, "inr"],
                  ["Forward delivery cost", (x: Totals) => x.forwardCost, "inr"],
                  ["Delivery cost %", (x: Totals) => x.deliveryCostPct, "pct"],
                  ["Returned orders", (x: Totals) => x.returnedOrders, "int"],
                  ["Net realisation", (x: Totals) => x.netRealisation, "inr"],
                  ["Delivery ROI %", (x: Totals) => x.roiPct, "pct"],
                ] as [string, (x: Totals) => number | null, Formatter][]
              ).map(([label, pick, f]) => (
                <tr key={label}>
                  <td className="py-1.5 pr-4 text-slate-700">{label}</td>
                  {byChannel.map(({ c, t: x }) => (
                    <td key={c} className="py-1.5 pr-4 text-right tabular-nums">
                      {fmt(pick(x), f)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Tables
        tables={tables(["products", "product_returns", "couriers"])}
        exportHref={exportHref}
        actions={{ products: isAdmin ? <Link href="/analytics/products" className="text-brand hover:underline">Map phone-order products</Link> : null }}
        rowHref={(view, key) => (view === "couriers" ? qs({ carrier: key }) : null)}
      />

      <div id="orders" className="scroll-mt-20">
        <Card
          title={show ? SHOW_LABEL[show] : "Orders"}
          actions={
            <span className="inline-flex flex-wrap items-center gap-2 text-xs text-slate-600">
              {show ? (
                <Link href={`${qs({ show: null })}#orders`} className="text-brand hover:underline">
                  Show all orders
                </Link>
              ) : null}
              <Download className="size-3.5" aria-hidden /> Export all columns:
              <a href={exportHref("orders", "xlsx")} className="text-brand hover:underline">
                Excel
              </a>
              <a href={exportHref("orders", "csv")} className="text-brand hover:underline">
                CSV
              </a>
            </span>
          }
        >
          <OrdersTable rows={rows as Record<string, string | number | null>[]} columns={ORDER_SCREEN_COLUMNS} addresses={addresses} />
        </Card>
      </div>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        {note ? <p className="text-xs text-slate-500">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Cards({ items }: { items: { label: string; value: number | null; prev: number | null; f: Formatter; goodWhenUp: boolean; formula?: string; href?: string; extra?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {items.map((c) => {
        const ch = change(c.value, c.prev);
        const good = ch === null ? null : c.goodWhenUp ? ch >= 0 : ch <= 0;
        const body = (
          <>
            <p className="flex items-center gap-1 text-xs font-medium text-slate-500">
              {c.label}
              {c.formula ? (
                <span tabIndex={0} aria-label={`How it's calculated: ${c.formula}`} title={c.formula} className="cursor-help rounded-full border border-slate-300 px-1 text-[10px] leading-4 text-slate-500">
                  i
                </span>
              ) : null}
            </p>
            <p className={clsx("mt-1 text-xl font-semibold tabular-nums", c.value !== null && c.value < 0 ? "text-red-700" : "text-slate-900")}>{fmt(c.value, c.f)}</p>
            {c.extra ? <p className="text-xs tabular-nums text-slate-600">{c.extra}</p> : null}
            <p className={clsx("mt-0.5 text-xs tabular-nums", good === null ? "text-slate-400" : good ? "text-green-700" : "text-red-700")}>{ch === null ? "no comparison" : `${ch >= 0 ? "▲" : "▼"} ${Math.abs(ch)}% vs previous period`}</p>
            {c.formula ? <div className="pointer-events-none absolute left-2 right-2 top-full z-20 mt-1 hidden rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-700 shadow-lg group-focus-within:block group-hover:block">{c.formula}</div> : null}
          </>
        );
        return c.href ? (
          <Link key={c.label} href={c.href} className="group relative block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand/40 hover:shadow">
            {body}
          </Link>
        ) : (
          <div key={c.label} className="group relative rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            {body}
          </div>
        );
      })}
    </div>
  );
}

function DataNotes({ unmatchedFulfilled, probable, noCharges, fees, isAdmin }: { unmatchedFulfilled: number; probable: number; noCharges: number; fees: boolean; isAdmin: boolean }) {
  const notes = [
    unmatchedFulfilled ? `${unmatchedFulfilled} Shopify order(s) are fulfilled but no courier shipment was found (carrier not connected, e.g. DTDC / Shadowfax / BlueDart, or an AWB your courier account doesn't know): their sales count, their delivery charges can't.` : null,
    probable ? `${probable} order(s) are matched to a courier shipment only "probably" (same phone, PIN, date and value): confirm or reject them on Data check.` : null,
    noCharges ? `${noCharges} shipment(s) have no courier charges yet (counted as ₹0).` : null,
    !fees ? "Payment gateway and Shopify fees are 0 %: set them in Settings → Analytics." : null,
  ].filter(Boolean);
  if (!notes.length) return null;
  return (
    <Card title="About these numbers">
      <ul className="list-disc space-y-1 pl-5 text-sm text-amber-900">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-3 text-sm">
        <Link href="/analytics/data-check" className="text-brand underline">
          Data check
        </Link>
        {isAdmin ? (
          <Link href="/settings#analytics" className="text-brand underline">
            Settings → Analytics
          </Link>
        ) : null}
      </div>
    </Card>
  );
}

function Tables({ tables, exportHref, rowHref, actions }: { tables: { view: AnalyticsView; table: ReturnType<typeof analyticsTable> }[]; exportHref: (v: AnalyticsView, f: string) => string; rowHref: (view: AnalyticsView, key: string) => string | null; actions?: Partial<Record<AnalyticsView, React.ReactNode>> }) {
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      {tables.map(({ view, table }) => (
        <Card
          key={view}
          title={table.title}
          actions={
            <span className="inline-flex flex-wrap items-center gap-2 text-xs text-slate-600">
              {actions?.[view]}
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
                          const val = c.value(r);
                          const text = typeof val === "number" ? fmt(val, columnFormat(c.key)) : (val || "—");
                          return (
                            <td key={c.key} className={clsx("py-1.5 pr-4", c.numeric && "text-right tabular-nums", typeof val === "number" && val < 0 && "text-red-700", val === "not mapped" && "text-amber-700")}>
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
