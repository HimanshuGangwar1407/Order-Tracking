import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Download } from "lucide-react";
import { Card, EmptyState, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { formatDate, formatMoney } from "@/lib/format";
import { can } from "@/lib/permissions";
import { COD_STATUS_LABELS, RTO_REASONS, RTO_STATUS_LABELS } from "@/lib/returns";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { CodTable, ReturnRow } from "./cod-ui";

export const metadata: Metadata = { title: "COD & Returns" };

const COD_STATUSES = ["PENDING", "COLLECTED", "REMITTED", "DISPUTED"] as const;
const RTO_STATUSES = ["INITIATED", "IN_TRANSIT", "RECEIVED", "CLOSED"] as const;

function ageDays(iso: string | null, now = Date.now()): number | null {
  return iso ? Math.floor((now - Date.parse(iso)) / 86_400_000) : null;
}

export default async function CodReturnsPage({ searchParams }: PageProps<"/cod-returns">) {
  const user = await requireUser();
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const tab = str("tab") === "returns" ? "returns" : "cod";
  const courier = /^[0-9a-f-]{36}$/i.test(str("courier")) ? str("courier") : "";
  const db = await supabaseServer();
  const settings = await getAppSettings();
  const tz = settings.timezone;
  const { data: couriers } = await db.from("couriers").select("id, name").order("name");

  if (tab === "cod") {
    const status = (COD_STATUSES as readonly string[]).includes(str("status")) ? str("status") : str("status") === "all" ? "all" : "open";
    const { data: all } = await db.from("cod_records").select("id, amount, status, collected_at, remitted_at, remittance_ref, shipment:shipments!inner(id, awb, order_no, current_status, delivered_at, ship_to_name, courier_id, courier:couriers(name))").limit(10000);
    const rows = (all ?? []).filter((r) => !courier || r.shipment.courier_id === courier);
    const byCourier = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const name = r.shipment.courier?.name ?? "—";
      const g = byCourier.get(name) ?? { PENDING: 0, COLLECTED: 0, REMITTED: 0, DISPUTED: 0, count: 0 };
      g[r.status] = (g[r.status] ?? 0) + Number(r.amount);
      g.count!++;
      byCourier.set(name, g);
    }
    const total = (s: string) => rows.filter((r) => r.status === s).reduce((n, r) => n + Number(r.amount), 0);
    const list = rows
      .filter((r) => (status === "all" ? true : status === "open" ? r.status === "PENDING" || r.status === "COLLECTED" || r.status === "DISPUTED" : r.status === status))
      .sort((a, b) => (a.collected_at ?? "9").localeCompare(b.collected_at ?? "9"));
    const overdue = rows.filter((r) => r.status === "COLLECTED" && (ageDays(r.collected_at) ?? 0) > 7);

    return (
      <div className="space-y-6">
        <Header tab={tab} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ["Pending (with the courier, not yet collected)", total("PENDING"), "text-slate-900"],
            ["Collected, awaiting remittance", total("COLLECTED"), "text-amber-700"],
            ["Remitted to you", total("REMITTED"), "text-green-700"],
            ["Disputed", total("DISPUTED"), "text-red-700"],
            ["Collected > 7 days, not remitted", overdue.reduce((n, r) => n + Number(r.amount), 0), "text-red-700"],
          ].map(([label, value, tone]) => (
            <div key={label as string} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">{label}</p>
              <p className={clsx("mt-1 text-xl font-semibold tabular-nums", tone as string)}>{formatMoney(value as number, "INR")}</p>
            </div>
          ))}
        </div>

        <Card title="By courier">
          {byCourier.size ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Courier</th>
                    <th className="py-2 pr-4 text-right">COD shipments</th>
                    {COD_STATUSES.map((s) => (
                      <th key={s} className="py-2 pr-4 text-right">
                        {COD_STATUS_LABELS[s]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...byCourier].map(([name, g]) => (
                    <tr key={name}>
                      <td className="py-2 pr-4 font-medium text-slate-900">{name}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{g.count}</td>
                      {COD_STATUSES.map((s) => (
                        <td key={s} className="py-2 pr-4 text-right tabular-nums">
                          {formatMoney(g[s] ?? 0, "INR")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-slate-500">No COD shipments yet.</p>
          )}
        </Card>

        <div className="flex flex-wrap items-end gap-2">
          <form className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="tab" value="cod" />
            <select name="status" defaultValue={status} className={inputClasses} aria-label="COD status">
              <option value="open">Open (pending, collected, disputed)</option>
              {COD_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {COD_STATUS_LABELS[s]}
                </option>
              ))}
              <option value="all">All</option>
            </select>
            <select name="courier" defaultValue={courier} className={inputClasses} aria-label="Courier">
              <option value="">All couriers</option>
              {(couriers ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button className={buttonClasses.primary}>Filter</button>
          </form>
          <a href="/api/exports/report?type=cod&format=xlsx&from=2000-01-01&to=2100-12-31" className="ml-auto inline-flex items-center gap-1 text-sm text-brand hover:underline">
            <Download className="size-4" aria-hidden /> COD reconciliation (Excel)
          </a>
        </div>

        {list.length ? (
          <CodTable
            canEdit={can(user.role, "cod.reconcile")}
            rows={list.slice(0, 500).map((r) => ({
              id: r.id,
              shipmentId: r.shipment.id,
              awb: r.shipment.awb ?? r.shipment.order_no,
              customer: r.shipment.ship_to_name ?? "—",
              courier: r.shipment.courier?.name ?? "—",
              amount: formatMoney(Number(r.amount), "INR"),
              status: COD_STATUS_LABELS[r.status] ?? r.status,
              delivered: formatDate(r.shipment.delivered_at, tz),
              collectedAge: r.status === "COLLECTED" ? ageDays(r.collected_at) : null,
              ref: r.remittance_ref,
            }))}
          />
        ) : (
          <EmptyState title="No COD shipments in this view">Cash-on-delivery shipments appear here with their collection and remittance status.</EmptyState>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------- returns
  const status = (RTO_STATUSES as readonly string[]).includes(str("status")) ? str("status") : str("status") === "all" ? "all" : "open";
  const reason = RTO_REASONS.some(([v]) => v === str("reason")) ? str("reason") : "";
  const [{ data: records }, { data: unrecorded }] = await Promise.all([
    db.from("rto_records").select("id, reason_code, reason, status, condition, initiated_at, received_at, shipment:shipments!inner(id, awb, order_no, ship_to_city, declared_value, payment_type, courier_id, courier:couriers(name))").order("initiated_at", { ascending: false }).limit(5000),
    db.from("shipments").select("id, awb, order_no, current_status, current_status_at, courier:couriers(name), rto:rto_records(id)").in("current_status", ["RTO_INITIATED", "RTO_DELIVERED"]).limit(1000),
  ]);
  const all = (records ?? []).filter((r) => !courier || r.shipment.courier_id === courier);
  const byReason = new Map<string, number>();
  for (const r of all) byReason.set(r.reason_code ?? "OTHER", (byReason.get(r.reason_code ?? "OTHER") ?? 0) + 1);
  const list = all.filter((r) => (status === "all" ? true : status === "open" ? r.status !== "CLOSED" : r.status === status)).filter((r) => !reason || r.reason_code === reason);
  const missing = (unrecorded ?? []).filter((s) => !s.rto || (Array.isArray(s.rto) && s.rto.length === 0));

  return (
    <div className="space-y-6">
      <Header tab={tab} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {RTO_STATUSES.map((s) => (
          <Link key={s} href={`/cod-returns?tab=returns&status=${s}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-100">
            <p className="text-xs font-medium text-slate-500">{RTO_STATUS_LABELS[s]}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{all.filter((r) => r.status === s).length}</p>
          </Link>
        ))}
      </div>
      <Card title="Return reasons">
        {byReason.size ? (
          <ul className="grid gap-2 sm:grid-cols-3">
            {RTO_REASONS.map(([code, label]) => {
              const n = byReason.get(code) ?? 0;
              return (
                <li key={code}>
                  <Link href={`/cod-returns?tab=returns&status=all&reason=${code}`} className={clsx("flex items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-slate-50", reason === code && "bg-brand-50")}>
                    <span>{label}</span>
                    <span className="font-medium tabular-nums">{n}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No returns recorded yet.</p>
        )}
      </Card>
      {missing.length ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {missing.length} shipment{missing.length === 1 ? " is" : "s are"} returning without a reason recorded:{" "}
          {missing.slice(0, 8).map((s, i) => (
            <span key={s.id}>
              {i ? ", " : ""}
              <Link href={`/shipments/${s.id}`} className="underline">
                {s.awb ?? s.order_no}
              </Link>
            </span>
          ))}
          {missing.length > 8 ? "…" : ""}. Open the shipment to record the reason.
        </p>
      ) : null}
      <form className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="tab" value="returns" />
        <select name="status" defaultValue={status} className={inputClasses} aria-label="Return status">
          <option value="open">Not closed</option>
          {RTO_STATUSES.map((s) => (
            <option key={s} value={s}>
              {RTO_STATUS_LABELS[s]}
            </option>
          ))}
          <option value="all">All</option>
        </select>
        <select name="reason" defaultValue={reason} className={inputClasses} aria-label="Reason">
          <option value="">All reasons</option>
          {RTO_REASONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <select name="courier" defaultValue={courier} className={inputClasses} aria-label="Courier">
          <option value="">All couriers</option>
          {(couriers ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <button className={buttonClasses.primary}>Filter</button>
        <a href="/api/exports/report?type=rto&format=xlsx&from=2000-01-01&to=2100-12-31" className="ml-auto inline-flex items-center gap-1 text-sm text-brand hover:underline">
          <Download className="size-4" aria-hidden /> Returns report (Excel)
        </a>
      </form>
      {list.length ? (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white shadow-sm">
          {list.slice(0, 300).map((r) => (
            <ReturnRow
              key={r.id}
              canEdit={can(user.role, "shipments.write")}
              row={{
                id: r.id,
                shipmentId: r.shipment.id,
                awb: r.shipment.awb ?? r.shipment.order_no,
                courier: r.shipment.courier?.name ?? "—",
                city: r.shipment.ship_to_city ?? "",
                value: formatMoney(Number(r.shipment.declared_value ?? 0), "INR"),
                reason: RTO_REASONS.find(([v]) => v === r.reason_code)?.[1] ?? r.reason_code ?? "—",
                details: r.reason,
                status: r.status,
                condition: r.condition ?? "",
                initiated: formatDate(r.initiated_at, tz),
                received: r.received_at ? formatDate(r.received_at, tz) : null,
              }}
            />
          ))}
        </ul>
      ) : (
        <EmptyState title="No returns in this view">Shipments returning to origin (RTO) are listed here with their reason and status.</EmptyState>
      )}
    </div>
  );
}

function Header({ tab }: { tab: "cod" | "returns" }) {
  return (
    <>
      <PageHeader title="COD & Returns" description="Reconcile cash-on-delivery with each courier and follow returned shipments until they're back in the warehouse." />
      <nav className="flex gap-1 border-b border-slate-200 text-sm">
        {[
          ["cod", "Cash on delivery"],
          ["returns", "Returns (RTO)"],
        ].map(([k, label]) => (
          <Link key={k} href={`/cod-returns?tab=${k}`} className={clsx("-mb-px border-b-2 px-3 py-2 font-medium", tab === k ? "border-brand text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800")}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
