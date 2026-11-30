import Link from "next/link";
import { StatusBadge } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import type { ShipmentListRow } from "@/server/shipments/queries";

export function ShipmentsTable({ rows, timeZone }: { rows: ShipmentListRow[]; timeZone: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      {/* Desktop table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">AWB / Order</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Courier</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last update</th>
              <th className="px-4 py-3">Dispatched</th>
              <th className="px-4 py-3">EDD</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <Link href={`/shipments/${s.id}`} className="font-medium text-brand-700 hover:underline">
                    {s.awb ?? "No AWB yet"}
                  </Link>
                  <div className="text-xs text-slate-500">{s.order_no}</div>
                </td>
                <td className="px-4 py-3">
                  <div className="text-slate-900">{s.ship_to_name ?? "—"}</div>
                  <div className="text-xs text-slate-500">
                    {[s.ship_to_city, s.ship_to_country].filter(Boolean).join(", ")}
                  </div>
                </td>
                <td className="px-4 py-3 text-slate-700">{s.courier?.name ?? "—"}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-col items-start gap-1">
                    <StatusBadge status={s.current_status} />
                    {s.is_delayed && s.current_status !== "DELAYED" ? <StatusBadge status="DELAYED" /> : null}
                  </div>
                </td>
                <td className="px-4 py-3 text-slate-600">
                  <div>{formatDateTime(s.current_status_at, timeZone)}</div>
                  <div className="max-w-56 truncate text-xs text-slate-500">{s.last_location ?? ""}</div>
                </td>
                <td className="px-4 py-3 text-slate-600">{formatDate(s.dispatched_at, timeZone)}</td>
                <td className="px-4 py-3 text-slate-600">{formatDate(s.edd, timeZone)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <ul className="divide-y divide-slate-100 md:hidden">
        {rows.map((s) => (
          <li key={s.id}>
            <Link href={`/shipments/${s.id}`} className="block px-4 py-3 hover:bg-slate-50">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">{s.awb ?? "No AWB yet"}</p>
                  <p className="truncate text-xs text-slate-500">
                    {s.order_no}{s.ship_to_name ? ` · ${s.ship_to_name}` : ""}
                  </p>
                </div>
                <StatusBadge status={s.current_status} />
              </div>
              <p className="mt-1 truncate text-xs text-slate-500">
                {s.courier?.name ?? "—"} · {[s.ship_to_city, s.ship_to_country].filter(Boolean).join(", ")} · EDD {formatDate(s.edd, timeZone)}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
