import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { ShipmentsTable } from "@/components/shipments/shipments-table";
import { NORMALIZED_STATUSES } from "@/lib/couriers/types";
import { STATUS_META, TONE_CLASSES } from "@/lib/status";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { getStatusSummary, listAttentionShipments } from "@/server/shipments/queries";

export const metadata: Metadata = { title: "Dashboard" };

const IN_FLIGHT_LIST = ["PICKED_UP", "IN_TRANSIT", "AT_HUB", "OUT_FOR_DELIVERY"];
const PROBLEM_LIST = ["DELIVERY_FAILED", "ON_HOLD", "DELAYED", "RTO_INITIATED", "LOST", "DAMAGED"];
const IN_FLIGHT = new Set(IN_FLIGHT_LIST);
const PROBLEM = new Set(PROBLEM_LIST);

export default async function DashboardPage() {
  await requireUser();
  const [summary, attention, settings] = await Promise.all([getStatusSummary(), listAttentionShipments(), getAppSettings()]);

  const byStatus = new Map(summary.map((r) => [r.status, Number(r.total)]));
  const total = summary.reduce((sum, r) => sum + Number(r.total), 0);
  const delayed = summary.reduce((sum, r) => sum + Number(r.delayed), 0);
  const sumWhere = (pred: (s: string) => boolean) =>
    summary.filter((r) => pred(r.status)).reduce((sum, r) => sum + Number(r.total), 0);
  const delivered = byStatus.get("DELIVERED") ?? 0;
  const rto = (byStatus.get("RTO_INITIATED") ?? 0) + (byStatus.get("RTO_DELIVERED") ?? 0);
  const pct = (n: number) => (total ? `${Math.round((n / total) * 100)}%` : "—");

  const tiles = [
    { label: "Total shipments", value: total, href: "/shipments" },
    { label: "In transit", value: sumWhere((s) => IN_FLIGHT.has(s)), href: `/shipments?status=${IN_FLIGHT_LIST.join(",")}` },
    { label: "Delivered", value: delivered, sub: pct(delivered), href: "/shipments?status=DELIVERED" },
    { label: "Delayed", value: delayed, sub: pct(delayed), href: "/shipments?delayed=1", tone: "text-amber-700" },
    { label: "Problems", value: sumWhere((s) => PROBLEM.has(s)), href: `/shipments?status=${PROBLEM_LIST.join(",")}`, tone: "text-red-700" },
    { label: "RTO", value: rto, sub: pct(rto), href: "/shipments?status=RTO_INITIATED,RTO_DELIVERED", tone: "text-red-700" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard" description="Live overview of all shipments across couriers." />

      {total === 0 ? (
        <EmptyState title="No shipments yet">Run the seed script for demo data, or create shipments (Phase 3).</EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {tiles.map((t) => (
              <Link key={t.label} href={t.href} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-100">
                <p className="text-xs font-medium text-slate-500">{t.label}</p>
                <p className={clsx("mt-1 text-2xl font-semibold tabular-nums text-slate-900", t.tone)}>{t.value}</p>
                {t.sub ? <p className="text-xs text-slate-500">{t.sub} of all</p> : null}
              </Link>
            ))}
          </div>

          <Card title="Shipments by status">
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {NORMALIZED_STATUSES.filter((s) => byStatus.get(s)).map((s) => {
                const count = byStatus.get(s) ?? 0;
                return (
                  <li key={s}>
                    <Link href={`/shipments?status=${s}`} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50">
                      <span className={clsx("size-2 shrink-0 rounded-full", TONE_CLASSES[STATUS_META[s].tone].dot)} />
                      <span className="flex-1 text-sm text-slate-700">{STATUS_META[s].label}</span>
                      <span className="text-sm font-medium tabular-nums text-slate-900">{count}</span>
                      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
                        <span
                          className={clsx("block h-full", TONE_CLASSES[STATUS_META[s].tone].dot)}
                          style={{ width: `${(count / total) * 100}%` }}
                        />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Card>

          <div>
            <h2 className="mb-3 text-sm font-semibold text-slate-900">Needs attention</h2>
            {attention.length ? (
              <ShipmentsTable rows={attention} timeZone={settings.timezone} />
            ) : (
              <EmptyState title="Nothing needs attention right now" />
            )}
          </div>
        </>
      )}
    </div>
  );
}
