import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Card, PageHeader } from "@/components/ui";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requirePagePermission } from "@/server/auth/session";
import { RebuildForm } from "../data-ui";

export const metadata: Metadata = { title: "Rebuild analytics data" };
// The rebuild reads Shopify and the couriers for up to a minute.
export const maxDuration = 60;

interface Details {
  shopify?: { fetched: number; created: number; updated: number; complete: boolean; error?: string };
  discovered?: { checked: number; added: number; notConnected: number; notFound: number; remaining: number };
  estimated?: { estimated: number; remaining: number };
  pincodes?: number;
  matching?: { shipments: number; matched: number; probable: number; unmatched: number; manual: number; duplicates: number };
  errors?: string[];
  ms?: number;
}

export default async function AnalyticsSyncPage() {
  await requirePagePermission("settings.manage");
  const db = supabaseAdmin();
  const { data: log } = await db.from("analytics_sync_log").select("id, created_at, kind, range_from, range_to, ok, message, details").order("created_at", { ascending: false }).limit(50);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Rebuild analytics data"
        description={
          <>
            Re-reads the Shopify orders placed in the chosen dates (as ordered, refunds, fulfillment tracking numbers), adds the Delhivery / Ekart shipments found on those fulfillments, estimates charges for shipments that have none, and matches shipments to orders again. It also runs by itself every 15 minutes, with Shopify webhooks in between.{" "}
            <Link href="/analytics" className="text-brand underline">
              Back to Analytics
            </Link>
          </>
        }
      />
      <Card title="Rebuild">
        <RebuildForm {...defaultRange()} />
        <p className="mt-3 text-xs text-slate-500">
          Shopify returns the last 60 days only (older orders need the read_all_orders permission). Courier shipments: Shipway lists every order (re-swept every 15 minutes); Delhivery One and Ekart can&apos;t list shipments by API, so they come from Shopify fulfillments, Ekart&apos;s webhook and your bookings here; other phone orders booked in their panels can be added with Shipments → Import (courier report). Billed charges: Analytics → Upload courier billing.
        </p>
      </Card>
      <Card title="Sync log">
        {log?.length ? (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">When</th>
                  <th className="py-2 pr-3 font-medium">What</th>
                  <th className="py-2 pr-3 text-right font-medium">Shopify read</th>
                  <th className="py-2 pr-3 text-right font-medium">Courier shipments added</th>
                  <th className="py-2 pr-3 text-right font-medium">Matched</th>
                  <th className="py-2 pr-3 text-right font-medium">Probable</th>
                  <th className="py-2 pr-3 text-right font-medium">Unmatched</th>
                  <th className="py-2 pr-3 font-medium">Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {log.map((l) => {
                  const d = (l.details ?? {}) as Details;
                  return (
                    <tr key={l.id} className="align-top">
                      <td className="whitespace-nowrap py-1.5 pr-3 text-xs text-slate-600">{new Date(l.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</td>
                      <td className="py-1.5 pr-3 text-xs">
                        {l.kind === "REBUILD" ? `Rebuild ${l.range_from} – ${l.range_to}` : "Automatic"}
                        <div className="text-slate-500">{l.message}</div>
                      </td>
                      <td className="py-1.5 pr-3 text-right text-xs tabular-nums">{d.shopify ? d.shopify.fetched : "—"}</td>
                      <td className="py-1.5 pr-3 text-right text-xs tabular-nums">{d.discovered ? d.discovered.added : "—"}</td>
                      <td className="py-1.5 pr-3 text-right text-xs tabular-nums">{d.matching?.matched ?? "—"}</td>
                      <td className="py-1.5 pr-3 text-right text-xs tabular-nums">{d.matching?.probable ?? "—"}</td>
                      <td className="py-1.5 pr-3 text-right text-xs tabular-nums">{d.matching?.unmatched ?? "—"}</td>
                      <td className={clsx("py-1.5 pr-3 text-xs", l.ok ? "text-slate-400" : "text-red-700")}>{[...(d.errors ?? []), d.shopify?.error].filter(Boolean).join("; ") || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">No sync yet.</p>
        )}
      </Card>
    </div>
  );
}

/** The last 60 days (IST): what Shopify returns without read_all_orders. */
function defaultRange(now = Date.now()) {
  const ist = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ms));
  return { from: ist(now - 59 * 86_400_000), to: ist(now) };
}
