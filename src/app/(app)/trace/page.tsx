import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";
import { Card, EmptyState, PageHeader, StatusBadge, buttonClasses, inputClasses } from "@/components/ui";
import { formatDate } from "@/lib/format";
import type { NormalizedStatus } from "@/lib/couriers/types";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { groupTrace, parseTraceFilters, traceProducts } from "@/server/trace/trace";

export const metadata: Metadata = { title: "Product Trace" };

export default async function TracePage({ searchParams }: PageProps<"/trace">) {
  await requireUser();
  const filters = parseTraceFilters(await searchParams);
  const settings = await getAppSettings();
  const tz = settings.timezone;
  const [rows, { data: recentBatches }] = await Promise.all([
    traceProducts(filters),
    filters.q ? Promise.resolve({ data: null }) : (await supabaseServer()).from("shipment_items").select("batch_no, sku").not("batch_no", "is", null).order("created_at", { ascending: false }).limit(200),
  ]);
  const groups = groupTrace(rows);
  const params = new URLSearchParams({ q: filters.q, ...(filters.exact ? { exact: "1" } : {}), ...(filters.from ? { from: filters.from } : {}), ...(filters.to ? { to: filters.to } : {}) });
  const suggestions = [...new Set((recentBatches ?? []).map((b) => b.batch_no as string))].slice(0, 12);

  return (
    <div className="space-y-6">
      <PageHeader title="Product trace" description="Find every shipment of a SKU, product or batch / lot number: who received it, when, through which courier and where it is now. Use it for recalls and complaints." />

      <form className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:grid-cols-[2fr_1fr_1fr_auto_auto]" role="search">
        <input name="q" defaultValue={filters.q} autoFocus placeholder="SKU, product name or batch number (e.g. B2611-034)" aria-label="Search" className={inputClasses} />
        <label className="text-xs text-slate-500">
          Shipped from
          <input type="date" name="from" defaultValue={filters.from} className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          to
          <input type="date" name="to" defaultValue={filters.to} className={inputClasses} />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="exact" value="1" defaultChecked={filters.exact} className="size-4 accent-brand" /> Exact match
        </label>
        <button className={buttonClasses.primary}>Trace</button>
      </form>

      {!filters.q ? (
        <EmptyState title="Search for a SKU, product or batch number">
          {suggestions.length ? (
            <span>
              Recent batches:{" "}
              {suggestions.map((b, i) => (
                <span key={b}>
                  {i ? ", " : ""}
                  <Link className="text-brand hover:underline" href={`/trace?q=${encodeURIComponent(b)}&exact=1`}>
                    {b}
                  </Link>
                </span>
              ))}
            </span>
          ) : (
            "Batch numbers come from the products on each shipment (form, import or courier sync)."
          )}
        </EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState title={`No shipments contain "${filters.q}"`}>Check the spelling, or untick “Exact match” to find partial matches.</EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700">
            <strong>{rows.length}</strong> shipment line{rows.length === 1 ? "" : "s"} · {new Set(rows.map((r) => r.shipmentId)).size} shipments ·{" "}
            {new Set(rows.map((r) => r.company ?? r.customer)).size} customers · {rows.reduce((n, r) => n + r.qty, 0)} units
            <span className="ml-auto inline-flex items-center gap-2">
              <Download className="size-4" aria-hidden /> Export for recall:
              {["xlsx", "csv", "pdf"].map((f) => (
                <a key={f} className="text-brand hover:underline" href={`/api/exports/trace?${params}&format=${f}`}>
                  {f === "xlsx" ? "Excel" : f.toUpperCase()}
                </a>
              ))}
            </span>
          </div>

          <Card title="By product and batch">
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">SKU / product</th>
                    <th className="py-2 pr-4">Batch</th>
                    <th className="py-2 pr-4 text-right">Units</th>
                    <th className="py-2 pr-4 text-right">Shipments</th>
                    <th className="py-2 pr-4 text-right">Customers</th>
                    <th className="py-2 pr-4 text-right">Delivered</th>
                    <th className="py-2 pr-4 text-right">On the way</th>
                    <th className="py-2 pr-4 text-right">Returned</th>
                    <th className="py-2 pr-4">Shipped between</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {groups.map((g) => (
                    <tr key={`${g.sku}|${g.batch}`}>
                      <td className="py-2 pr-4">
                        <div className="font-medium text-slate-900">{g.sku}</div>
                        <div className="text-xs text-slate-500">{g.product}</div>
                      </td>
                      <td className="py-2 pr-4">
                        {g.batch ? (
                          <Link href={`/trace?q=${encodeURIComponent(g.batch)}&exact=1`} className="text-brand hover:underline">
                            {g.batch}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums">{g.qty}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{g.shipments}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{g.customers}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{g.delivered}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{g.inTransit}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{g.returned}</td>
                      <td className="py-2 pr-4 text-xs text-slate-600">
                        {formatDate(g.first, tz)} – {formatDate(g.last, tz)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Every shipment">
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Shipped</th>
                    <th className="py-2 pr-4">Customer / distributor</th>
                    <th className="py-2 pr-4">Destination</th>
                    <th className="py-2 pr-4">Product</th>
                    <th className="py-2 pr-4 text-right">Qty</th>
                    <th className="py-2 pr-4">AWB / order</th>
                    <th className="py-2 pr-4">Courier</th>
                    <th className="py-2 pr-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.slice(0, 500).map((r, i) => (
                    <tr key={`${r.shipmentId}-${r.sku}-${i}`}>
                      <td className="py-2 pr-4 text-xs text-slate-600">{formatDate(r.date, tz)}</td>
                      <td className="py-2 pr-4">
                        <div className="text-slate-900">{r.company ?? r.customer}</div>
                        {r.company ? <div className="text-xs text-slate-500">{r.customer}</div> : null}
                      </td>
                      <td className="py-2 pr-4 text-xs">{[r.city, r.state, r.country !== "IN" ? r.country : null].filter(Boolean).join(", ")}</td>
                      <td className="py-2 pr-4 text-xs">
                        {r.sku}
                        {r.batch ? ` · ${r.batch}` : ""}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums">{r.qty}</td>
                      <td className="py-2 pr-4">
                        <Link href={`/shipments/${r.shipmentId}`} className="text-brand-700 hover:underline">
                          {r.awb ?? "No AWB"}
                        </Link>
                        <div className="text-xs text-slate-500">{r.orderNo}</div>
                      </td>
                      <td className="py-2 pr-4">{r.courier ?? "—"}</td>
                      <td className="py-2 pr-4">
                        <StatusBadge status={r.status as NormalizedStatus} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 500 ? <p className="mt-2 text-xs text-slate-500">Showing the first 500 lines; the export contains all {rows.length}.</p> : null}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
