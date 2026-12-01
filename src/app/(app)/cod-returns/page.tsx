import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import clsx from "clsx";
import { Download } from "lucide-react";
import { Card, EmptyState, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { formatDate, formatMoney } from "@/lib/format";
import { can } from "@/lib/permissions";
import { RTO_REASONS, RTO_STATUS_LABELS } from "@/lib/returns";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { ReturnRow } from "./cod-ui";

export const metadata: Metadata = { title: "Returns" };

const RTO_STATUSES = ["INITIATED", "IN_TRANSIT", "RECEIVED", "CLOSED"] as const;

export default async function CodReturnsPage({ searchParams }: PageProps<"/cod-returns">) {
  const user = await requireUser();
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  // COD moved to its own page (COD & Remittance); old links still work.
  if (str("tab") === "cod") redirect("/cod-remittance");
  const courier = /^[0-9a-f-]{36}$/i.test(str("courier")) ? str("courier") : "";
  const db = await supabaseServer();
  const settings = await getAppSettings();
  const tz = settings.timezone;
  const { data: couriers } = await db.from("couriers").select("id, name").order("name");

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
      <Header />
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

function Header() {
  return (
    <PageHeader
      title="Returns"
      description={
        <>
          Follow returned shipments (RTO) until they&apos;re back in the warehouse. Cash on delivery is on{" "}
          <Link href="/cod-remittance" className="text-brand underline">
            COD &amp; Remittance
          </Link>
          .
        </>
      }
    />
  );
}
