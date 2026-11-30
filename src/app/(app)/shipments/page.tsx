import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { EmptyState, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { ShipmentsTable } from "@/components/shipments/shipments-table";
import { NORMALIZED_STATUSES } from "@/lib/couriers/types";
import { STATUS_META } from "@/lib/status";
import { can } from "@/lib/permissions";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { listCourierOptions, listShipments, PAGE_SIZE, parseShipmentFilters } from "@/server/shipments/queries";

export const metadata: Metadata = { title: "Shipments" };

export default async function ShipmentsPage({ searchParams }: PageProps<"/shipments">) {
  const user = await requireUser();
  const filters = parseShipmentFilters(await searchParams);
  const [{ rows, total }, couriers, settings] = await Promise.all([
    listShipments(filters),
    listCourierOptions(),
    getAppSettings(),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const pageHref = (page: number) => {
    const p = new URLSearchParams();
    if (filters.q) p.set("q", filters.q);
    if (filters.statuses.length) p.set("status", filters.statuses.join(","));
    if (filters.courierId) p.set("courier", filters.courierId);
    if (filters.delayedOnly) p.set("delayed", "1");
    p.set("page", String(page));
    return `/shipments?${p}`;
  };

  return (
    <div>
      <PageHeader
        title="Shipments"
        description={`${total} shipment${total === 1 ? "" : "s"}`}
        actions={
          can(user.role, "shipments.write") ? (
            <Link href="/shipments/new" className={buttonClasses.primary}>
              <Plus className="size-4" aria-hidden /> Add shipments
            </Link>
          ) : null
        }
      />

      <form className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto_auto]" role="search">
        <input
          name="q"
          defaultValue={filters.q}
          placeholder="Search AWB, order, invoice, customer, phone, email"
          aria-label="Search shipments"
          className={inputClasses}
        />
        <select name="status" defaultValue={filters.statuses.join(",")} aria-label="Status" className={inputClasses}>
          <option value="">All statuses</option>
          {filters.statuses.length > 1 ? <option value={filters.statuses.join(",")}>Selected statuses</option> : null}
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
        <label className="flex items-center gap-2 px-1 text-sm text-slate-700">
          <input type="checkbox" name="delayed" value="1" defaultChecked={filters.delayedOnly} className="size-4 accent-brand" />
          Delayed only
        </label>
        <div className="flex gap-2">
          <button className={buttonClasses.primary}>Filter</button>
          <Link href="/shipments" className={buttonClasses.secondary}>
            Reset
          </Link>
        </div>
      </form>

      {rows.length ? (
        <>
          <ShipmentsTable rows={rows} timeZone={settings.timezone} />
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
        <EmptyState title={total === 0 && !filters.q && !filters.statuses.length && !filters.courierId && !filters.delayedOnly ? "No shipments yet" : "No shipments match these filters"}>
          {can(user.role, "shipments.write") ? (
            <Link href="/shipments/new" className="text-brand underline">
              Add shipments by tracking ID
            </Link>
          ) : null}
        </EmptyState>
      )}
    </div>
  );
}
