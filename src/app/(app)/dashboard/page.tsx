import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Card, EmptyState, PageHeader, StatusBadge, buttonClasses, inputClasses } from "@/components/ui";
import { CategoryBars, PerDayChart } from "@/components/dashboard/charts";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { NORMALIZED_STATUSES, type NormalizedStatus } from "@/lib/couriers/types";
import { carriedBy, carrierLabel } from "@/lib/couriers/carrier";
import { formatDate, formatDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { STATUS_META } from "@/lib/status";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { TYPE_LABELS, type ExceptionType } from "@/server/exceptions/engine";
import { getAppSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Dashboard" };

const DAY = 86_400_000;
const RANGES = [
  ["today", "Today", 0],
  ["7d", "7 days", 6],
  ["30d", "30 days", 29],
  ["90d", "90 days", 89],
] as const;

function istDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

/** The selected period as IST dates plus the timestamps the SQL functions take. */
function period(sp: Record<string, string | string[] | undefined>, now = Date.now()) {
  const ok = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const key = typeof sp.range === "string" ? sp.range : "30d";
  let from: string;
  let to = istDate(now);
  if (key === "custom" && ok(sp.from) && ok(sp.to)) {
    from = sp.from <= sp.to ? sp.from : sp.to;
    to = sp.from <= sp.to ? sp.to : sp.from;
  } else {
    const r = RANGES.find(([k]) => k === key) ?? RANGES[2];
    from = istDate(now - r[2] * DAY);
  }
  const fromTs = `${from}T00:00:00+05:30`;
  const toTs = new Date(Date.parse(`${to}T00:00:00+05:30`) + DAY).toISOString();
  return { key: RANGES.some(([k]) => k === key) || key === "custom" ? key : "30d", from, to, fromTs, toTs, today: istDate(now) };
}

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const user = await requireUser();
  const p = period(await searchParams);
  const settings = await getAppSettings();
  const tz = settings.timezone;
  const db = await supabaseServer();

  const [kpiRes, perDayRes, perfRes, statusRes, recentRes, excRes, anyRes, codRes] = await Promise.all([
    db.rpc("dashboard_kpis", { from_ts: p.fromTs, to_ts: p.toTs }),
    db.rpc("shipments_per_day", { from_ts: p.fromTs, to_ts: p.toTs, tz }),
    db.rpc("courier_performance", { from_ts: p.fromTs, to_ts: p.toTs, by_state: false }),
    db.from("shipments").select("current_status, carrier_name, courier:couriers(name)").gte("shipment_date", p.fromTs).lt("shipment_date", p.toTs).limit(20000),
    db.from("shipments").select("id, awb, order_no, current_status, shipment_date, ship_to_name, ship_to_city, carrier_name, courier:couriers(name)").order("shipment_date", { ascending: false }).limit(8),
    db.from("exceptions").select("id, type, priority, opened_at, shipment:shipments(id, awb, order_no)").neq("status", "RESOLVED").order("opened_at", { ascending: false }).limit(8),
    db.from("shipments").select("id", { count: "exact", head: true }),
    // COD the couriers hold (delivered, not yet remitted), as of today: real shipments only.
    db.from("cod_records").select("amount, expected_remittance_on, shipment:shipments!inner(is_demo)").eq("status", "COLLECTED").eq("shipment.is_demo", false).limit(20000),
  ]);
  const todayIst = p.today;
  const codHeld = (codRes.data ?? []).reduce((s, c) => s + Number(c.amount), 0);
  const codOverdue = (codRes.data ?? []).filter((c) => c.expected_remittance_on && c.expected_remittance_on < todayIst).reduce((s, c) => s + Number(c.amount), 0);
  const k = (kpiRes.data ?? {}) as Record<string, number>;
  const n = (key: string) => Number(k[key] ?? 0);
  const total = n("total");
  const qs = (status: string) => `/shipments?${new URLSearchParams({ status, from: p.from, to: p.to })}`;

  const tiles: { label: string; value: string; href: string; tone?: string; sub?: string; subTone?: string }[] = [
    { label: "Total shipments", value: String(total), href: `/shipments?from=${p.from}&to=${p.to}` },
    { label: "In transit", value: String(n("in_transit")), href: qs("PICKED_UP,IN_TRANSIT,AT_HUB"), tone: "text-blue-700" },
    { label: "Out for delivery", value: String(n("out_for_delivery")), href: qs("OUT_FOR_DELIVERY"), tone: "text-blue-700" },
    { label: "Delivered", value: String(n("delivered")), href: qs("DELIVERED"), tone: "text-green-700", sub: total ? `${Math.round((n("delivered") / total) * 100)}% of all` : undefined },
    { label: "Delayed", value: String(n("delayed")), href: `/shipments?delayed=1&from=${p.from}&to=${p.to}`, tone: "text-amber-700" },
    { label: "Exceptions open", value: String(n("exceptions_open")), href: "/exceptions", tone: "text-red-700" },
    { label: "RTO", value: String(n("rto")), href: qs("RTO_INITIATED,RTO_DELIVERED"), tone: "text-red-700" },
    { label: "COD pending remittance", value: `₹${Math.round(codHeld).toLocaleString("en-IN")}`, href: codOverdue ? "/cod-remittance?tab=pending&overdue=1" : "/cod-remittance?tab=pending", tone: codOverdue ? "text-amber-700" : undefined, sub: codOverdue ? `₹${Math.round(codOverdue).toLocaleString("en-IN")} overdue` : "delivered, not yet remitted", subTone: codOverdue ? "text-red-700 font-medium" : undefined },
  ];

  const perDay = (perDayRes.data ?? []).map((d) => ({ day: d.day, label: new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(`${d.day}T12:00:00Z`)), total: Number(d.total) }));
  const counts = new Map<string, number>();
  for (const s of statusRes.data ?? []) counts.set(s.current_status, (counts.get(s.current_status) ?? 0) + 1);
  const statusBars = NORMALIZED_STATUSES.filter((s) => counts.get(s)).map((s) => ({ name: STATUS_META[s].label, value: counts.get(s)!, tone: STATUS_META[s].tone, href: qs(s) }));
  const perf = perfRes.data ?? [];
  // Volume by who carries the parcel: a Delhivery parcel booked through Shipway counts for Delhivery.
  const byCarrier = new Map<string, number>();
  for (const s of statusRes.data ?? []) {
    const c = carriedBy(s.carrier_name, s.courier?.name) ?? "No courier";
    byCarrier.set(c, (byCarrier.get(c) ?? 0) + 1);
  }
  const courierBars = [...byCarrier].map(([name, value]) => ({ name, value, href: name === "No courier" ? undefined : `/shipments?${new URLSearchParams({ carrier: name, from: p.from, to: p.to })}` })).sort((a, b) => b.value - a.value);
  const onTimeBars = perf.filter((c) => Number(c.delivered_with_edd) > 0).map((c) => ({ name: c.courier_name, value: Math.round((Number(c.on_time) / Number(c.delivered_with_edd)) * 100) }));
  const overallOnTime = n("delivered_with_edd") ? Math.round((n("on_time_delivered") / n("delivered_with_edd")) * 100) : null;
  const nothingAtAll = (anyRes.count ?? 0) === 0;

  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard" description={`Shipments dated (order date) ${p.from === p.to ? `on ${formatDate(`${p.from}T12:00:00+05:30`, tz)}` : `from ${formatDate(`${p.from}T12:00:00+05:30`, tz)} to ${formatDate(`${p.to}T12:00:00+05:30`, tz)}`}.`} actions={<RealtimeRefresh />} />

      <form className="flex flex-wrap items-end gap-2">
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
          {RANGES.map(([key, label]) => (
            <Link key={key} href={`/dashboard?range=${key}`} className={clsx("rounded-md px-3 py-1", p.key === key ? "bg-white font-medium text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}>
              {label}
            </Link>
          ))}
        </div>
        <input type="hidden" name="range" value="custom" />
        <label className="text-xs text-slate-500">
          From
          <input type="date" name="from" defaultValue={p.from} className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          To
          <input type="date" name="to" defaultValue={p.to} className={inputClasses} />
        </label>
        <button className={buttonClasses.secondary}>Apply</button>
      </form>

      {nothingAtAll ? (
        <EmptyState title="No shipments yet">
          {can(user.role, "shipments.write") ? (
            <span>
              <Link href="/shipments/new" className="text-brand underline">
                Create your first shipment
              </Link>
              ,{" "}
              <Link href="/shipments/import" className="text-brand underline">
                import a spreadsheet
              </Link>{" "}
              or{" "}
              <Link href="/shipments/new?tab=awb" className="text-brand underline">
                add tracking IDs
              </Link>
              : the dashboard fills in from there.
            </span>
          ) : (
            "The dashboard fills in as your team adds shipments."
          )}
        </EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
            {tiles.map((t) => (
              <Link key={t.label} href={t.href} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-100">
                <p className="text-xs font-medium text-slate-500">{t.label}</p>
                <p className={clsx("mt-1 truncate text-2xl font-semibold tabular-nums text-slate-900", t.value.length > 8 && "text-xl", t.tone)} title={t.value}>{t.value}</p>
                {t.sub ? <p className={clsx("text-xs text-slate-500", t.subTone)}>{t.sub}</p> : null}
              </Link>
            ))}
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card title="Shipments per day">
              <PerDayChart data={perDay} />
            </Card>
            <Card title="Status breakdown">
              <CategoryBars data={statusBars} ariaLabel="Shipments by current status" />
            </Card>
            <Card title="Volume by carrier">
              <CategoryBars data={courierBars} ariaLabel="Shipments per carrier" />
            </Card>
            <Card title={`On-time delivery${overallOnTime !== null ? `: ${overallOnTime}% overall` : ""}`}>
              {onTimeBars.length ? (
                <CategoryBars data={onTimeBars} unit="%" max={100} ariaLabel="Share of deliveries on or before the expected date, per courier" />
              ) : (
                <p className="py-8 text-center text-sm text-slate-500">On-time % appears once shipments with an expected date are delivered.</p>
              )}
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card
              title="Recent shipments"
              actions={
                <Link href="/shipments" className="text-xs text-brand hover:underline">
                  All shipments
                </Link>
              }
            >
              <ul className="divide-y divide-slate-100">
                {(recentRes.data ?? []).map((s) => (
                  <li key={s.id}>
                    <Link href={`/shipments/${s.id}`} className="flex items-center justify-between gap-3 py-2 hover:bg-slate-50">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">{s.awb ?? s.order_no}</p>
                        <p className="truncate text-xs text-slate-500">
                          {carrierLabel(s.carrier_name, s.courier?.name)} · {[s.ship_to_name, s.ship_to_city].filter(Boolean).join(", ")} · {formatDateTime(s.shipment_date, tz)}
                        </p>
                      </div>
                      <StatusBadge status={s.current_status as NormalizedStatus} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
            <Card
              title="Latest exceptions"
              actions={
                <Link href="/exceptions" className="text-xs text-brand hover:underline">
                  Exception queue
                </Link>
              }
            >
              {(excRes.data ?? []).length ? (
                <ul className="divide-y divide-slate-100">
                  {(excRes.data ?? []).map((e) => (
                    <li key={e.id}>
                      <Link href={`/exceptions?id=${e.id}`} className="flex items-center justify-between gap-3 py-2 hover:bg-slate-50">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-900">{TYPE_LABELS[e.type as ExceptionType]}</p>
                          <p className="truncate text-xs text-slate-500">
                            {e.shipment?.awb ?? e.shipment?.order_no} · opened {formatDateTime(e.opened_at, tz)}
                          </p>
                        </div>
                        <span className={clsx("rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase", e.priority === "CRITICAL" ? "bg-red-600 text-white" : e.priority === "HIGH" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800")}>
                          {e.priority.toLowerCase()}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">No open exceptions: everything is on track.</p>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
