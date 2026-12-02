import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus, Upload, Send } from "lucide-react";
import { EmptyState, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { ShipmentsTable, type TableRow } from "@/components/shipments/shipments-table";
import { NORMALIZED_STATUSES } from "@/lib/couriers/types";
import { countryName } from "@/lib/format";
import { can } from "@/lib/permissions";
import { STATUS_META } from "@/lib/status";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { filtersToParams, hasActiveFilters, listCountries, listCarrierOptions, listCourierOptions, listShipments, listStates, PAGE_SIZES, parseShipmentFilters } from "@/server/shipments/queries";

export const metadata: Metadata = { title: "Shipments" };

export default async function ShipmentsPage({ searchParams }: PageProps<"/shipments">) {
  const user = await requireUser();
  const filters = parseShipmentFilters(await searchParams);
  const db = await supabaseServer();
  const [{ rows, total }, couriers, carriers, settings, states, countries, demo] = await Promise.all([
    listShipments(filters),
    listCourierOptions(),
    listCarrierOptions(),
    getAppSettings(),
    listStates(),
    listCountries(),
    db.from("shipments").select("id", { count: "exact", head: true }).eq("is_demo", true),
  ]);
  const pages = Math.max(1, Math.ceil(total / filters.pageSize));
  const canWrite = can(user.role, "shipments.write");
  const exportHref = (format: string) => `/api/exports/shipments?${filtersToParams({ ...filters, page: 1 }, { format })}`;
  const pageHref = (page: number) => `/shipments?${filtersToParams({ ...filters, page })}`;
  const filtered = hasActiveFilters(filters);

  return (
    <div>
      <PageHeader
        title="Shipments"
        description={`${total} shipment${total === 1 ? "" : "s"}${filtered ? " match the filters" : ""}`}
        actions={
          canWrite ? (
            <>
              <Link href="/shipments/import" className={buttonClasses.secondary}>
                <Upload className="size-4" aria-hidden /> Import
              </Link>
              <Link href="/shipments/new" className={buttonClasses.secondary}>
                <Plus className="size-4" aria-hidden /> New shipment
              </Link>
              <Link href="/send" className={buttonClasses.primary}>
                <Send className="size-4" aria-hidden /> Send a parcel
              </Link>
            </>
          ) : null
        }
      />

      <form className="mb-4 space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm" role="search">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <input
            name="q"
            defaultValue={filters.q}
            placeholder="AWB, order, invoice, customer, phone, SKU, product or batch"
            aria-label="Search shipments"
            className={`${inputClasses} sm:col-span-2`}
          />
          <select name="status" defaultValue={filters.statuses.join(",")} aria-label="Status" className={inputClasses}>
            <option value="">All statuses</option>
            {filters.statuses.length > 1 ? <option value={filters.statuses.join(",")}>Selected statuses</option> : null}
            <option value="PICKED_UP,IN_TRANSIT,AT_HUB,OUT_FOR_DELIVERY">In transit (all)</option>
            <option value="DELIVERY_FAILED,ON_HOLD,DELAYED,RTO_INITIATED,LOST,DAMAGED">Problems (all)</option>
            {NORMALIZED_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>
          <select name="courier" defaultValue={filters.courierId ?? ""} aria-label="Courier" className={inputClasses}>
            <option value="">All couriers</option>
            {couriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
          <label className="text-xs text-slate-500">
            From
            <input type="date" name="from" defaultValue={filters.from} className={inputClasses} />
          </label>
          <label className="text-xs text-slate-500">
            To
            <input type="date" name="to" defaultValue={filters.to} className={inputClasses} />
          </label>
          <label className="text-xs text-slate-500">
            State
            <input name="state" list="states" defaultValue={filters.state} placeholder="Any" className={inputClasses} />
            <datalist id="states">
              {states.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label className="text-xs text-slate-500">
            Country
            <select name="country" defaultValue={filters.country ?? ""} className={inputClasses}>
              <option value="">Any</option>
              {countries.map((c) => (
                <option key={c} value={c}>
                  {countryName(c)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-500">
            Carried by
            <select name="carrier" defaultValue={filters.carrier ?? ""} className={inputClasses}>
              <option value="">Any carrier</option>
              {carriers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-500">
            Payment
            <select name="payment" defaultValue={filters.payment ?? ""} className={inputClasses}>
              <option value="">Any</option>
              <option value="PREPAID">Prepaid</option>
              <option value="COD">COD</option>
            </select>
          </label>
          <label className="text-xs text-slate-500">
            Per page
            <select name="size" defaultValue={String(filters.pageSize)} className={inputClasses}>
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-col justify-end gap-1 text-sm text-slate-700">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="delayed" value="1" defaultChecked={filters.delayedOnly} className="size-4 accent-brand" />
              Delayed only
            </label>
            {(demo.count ?? 0) > 0 ? (
              <select name="demo" defaultValue={filters.demo ?? ""} aria-label="Demo data" className={`${inputClasses} py-1 text-xs`}>
                <option value="">Demo + real</option>
                <option value="hide">Real only</option>
                <option value="only">Demo only</option>
              </select>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className={buttonClasses.primary}>Apply filters</button>
          <Link href="/shipments" className={buttonClasses.secondary}>
            Reset
          </Link>
          {filters.sort !== "created" ? <input type="hidden" name="sort" value={filters.sort} /> : null}
          {filters.dir !== "desc" ? <input type="hidden" name="dir" value={filters.dir} /> : null}
          {total > 0 ? (
            <div className="ml-auto flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <span className="inline-flex items-center gap-1">
                <Download className="size-4" aria-hidden /> Export {total > 5000 ? "first 5000" : `all ${total}`}:
              </span>
              <a className="text-brand hover:underline" href={exportHref("xlsx")}>
                Excel
              </a>
              <a className="text-brand hover:underline" href={exportHref("csv")}>
                CSV
              </a>
              <a className="text-brand hover:underline" href={exportHref("pdf")}>
                PDF
              </a>
            </div>
          ) : null}
        </div>
      </form>

      {rows.length ? (
        <>
          <ShipmentsTable rows={rows as unknown as TableRow[]} timeZone={settings.timezone} canRefresh={can(user.role, "tracking.refresh")} canWrite={canWrite} />
          {pages > 1 ? (
            <nav className="mt-4 flex items-center justify-between text-sm text-slate-600" aria-label="Pagination">
              <span>
                Page {filters.page} of {pages}
              </span>
              <div className="flex gap-2">
                {filters.page > 1 ? (
                  <Link href={pageHref(filters.page - 1)} className={buttonClasses.secondary}>
                    Previous
                  </Link>
                ) : null}
                {filters.page < pages ? (
                  <Link href={pageHref(filters.page + 1)} className={buttonClasses.secondary}>
                    Next
                  </Link>
                ) : null}
              </div>
            </nav>
          ) : null}
        </>
      ) : (
        <EmptyState title={filtered ? "No shipments match these filters" : "No shipments yet"}>
          {filtered ? (
            <Link href="/shipments" className="text-brand underline">
              Clear the filters
            </Link>
          ) : canWrite ? (
            <span>
              <Link href="/shipments/new" className="text-brand underline">
                Create your first shipment
              </Link>{" "}
              or{" "}
              <Link href="/shipments/import" className="text-brand underline">
                import shipments from a spreadsheet
              </Link>
              .
            </span>
          ) : (
            "Shipments created by your team will appear here."
          )}
        </EmptyState>
      )}
    </div>
  );
}
