import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, PageHeader, StatusBadge, buttonClasses, inputClasses } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import type { NormalizedStatus } from "@/lib/couriers/types";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { sanitizeSearch } from "@/server/shipments/queries";

export const metadata: Metadata = { title: "Track" };

const MAX_REFS = 200;

/** Split pasted references (new lines, commas, spaces, tabs) into unique values. */
function parseRefs(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((r) => sanitizeSearch(r).replace(/\s+/g, "")).filter((r) => r.length >= 3))].slice(0, MAX_REFS);
}

export default async function TrackPage({ searchParams }: PageProps<"/track">) {
  await requireUser();
  const { ref } = await searchParams;
  const text = typeof ref === "string" ? ref : "";
  const refs = parseRefs(text);
  const settings = await getAppSettings();

  type Row = {
    id: string;
    awb: string | null;
    order_no: string;
    invoice_no: string | null;
    current_status: string;
    current_status_at: string;
    last_location: string | null;
    edd: string | null;
    ship_to_name: string | null;
    ship_to_city: string | null;
    is_delayed: boolean;
    courier: { name: string } | null;
  };
  let rows: Row[] = [];
  if (refs.length) {
    const db = await supabaseServer();
    const list = refs.join(",");
    const { data } = await db
      .from("shipments")
      .select("id, awb, order_no, invoice_no, current_status, current_status_at, last_location, edd, ship_to_name, ship_to_city, is_delayed, courier:couriers(name)")
      .or(`awb.in.(${list}),order_no.in.(${list}),invoice_no.in.(${list})`)
      .limit(500);
    rows = (data ?? []) as Row[];
    // One reference, one shipment: go straight to it.
    if (refs.length === 1 && rows.length === 1) redirect(`/shipments/${rows[0]!.id}`);
  }
  const found = new Set(rows.flatMap((r) => [r.awb, r.order_no, r.invoice_no].filter(Boolean).map((v) => v!.toUpperCase())));
  const missing = refs.filter((r) => !found.has(r.toUpperCase()));

  return (
    <div className="space-y-6">
      <PageHeader title="Track" description="Look up one or many shipments by AWB, order number or invoice number." />
      <form className="space-y-2" role="search">
        <textarea
          name="ref"
          defaultValue={text}
          rows={refs.length > 1 ? 4 : 2}
          autoFocus
          placeholder={"One AWB / order number, or many: one per line or separated by commas\ne.g. 1490012345678, FMPC0005012345, ORD-10421"}
          aria-label="References"
          className={`${inputClasses} font-mono text-sm`}
        />
        <div className="flex items-center gap-2">
          <button className={buttonClasses.primary}>Track</button>
          {refs.length ? (
            <Link href="/track" className={buttonClasses.secondary}>
              Clear
            </Link>
          ) : null}
          <span className="text-xs text-slate-500">Up to {MAX_REFS} at once.</span>
        </div>
      </form>

      {refs.length ? (
        <Card title={`${rows.length} shipment${rows.length === 1 ? "" : "s"} found for ${refs.length} reference${refs.length === 1 ? "" : "s"}`}>
          {rows.length ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">AWB / Order</th>
                    <th className="py-2 pr-4">Courier</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Last update</th>
                    <th className="py-2 pr-4">EDD</th>
                    <th className="py-2 pr-4">Customer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-4">
                        <Link href={`/shipments/${r.id}`} className="font-medium text-brand-700 hover:underline">
                          {r.awb ?? "No AWB"}
                        </Link>
                        <div className="text-xs text-slate-500">{r.order_no}</div>
                      </td>
                      <td className="py-2 pr-4">{r.courier?.name ?? "—"}</td>
                      <td className="py-2 pr-4">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge status={r.current_status as NormalizedStatus} />
                          {r.is_delayed && r.current_status !== "DELAYED" ? <StatusBadge status="DELAYED" /> : null}
                        </div>
                      </td>
                      <td className="py-2 pr-4 text-xs text-slate-600">
                        {formatDateTime(r.current_status_at, settings.timezone)}
                        {r.last_location ? <div>{r.last_location}</div> : null}
                      </td>
                      <td className="py-2 pr-4">{formatDate(r.edd, "UTC")}</td>
                      <td className="py-2 pr-4">{[r.ship_to_name, r.ship_to_city].filter(Boolean).join(", ") || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {missing.length ? (
            <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p>
                Not found ({missing.length}): <span className="font-mono">{missing.join(", ")}</span>
              </p>
              <p className="mt-1 text-xs">
                Not in the app yet?{" "}
                <Link className="underline" href="/shipments/new?tab=awb">
                  Add them by tracking ID
                </Link>{" "}
                and the courier is detected automatically. For partial matches use the{" "}
                <Link className="underline" href={`/shipments?q=${encodeURIComponent(missing[0] ?? "")}`}>
                  shipment search
                </Link>
                .
              </p>
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
