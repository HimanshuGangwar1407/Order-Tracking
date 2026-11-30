import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Card, EmptyState, PageHeader, StatusBadge, buttonClasses, inputClasses } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import type { NormalizedStatus } from "@/lib/couriers/types";
import { can } from "@/lib/permissions";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { EXCEPTION_TYPES, TYPE_LABELS, type ExceptionType } from "@/server/exceptions/engine";
import { getAppSettings } from "@/server/settings";
import { ExceptionEditor, ScanNowButton } from "./exception-ui";

export const metadata: Metadata = { title: "Exceptions" };
export const maxDuration = 60;

const STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED"] as const;
const PRIORITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
const PRIORITY_CLASS: Record<string, string> = {
  CRITICAL: "bg-red-600 text-white",
  HIGH: "bg-red-50 text-red-700 ring-1 ring-red-600/20",
  MEDIUM: "bg-amber-50 text-amber-800 ring-1 ring-amber-600/30",
  LOW: "bg-slate-100 text-slate-600",
};
const STATUS_LABEL: Record<string, string> = { OPEN: "Open", IN_PROGRESS: "In progress", RESOLVED: "Resolved" };
const PAGE = 30;

export default async function ExceptionsPage({ searchParams }: PageProps<"/exceptions">) {
  const user = await requireUser();
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const status = (STATUSES as readonly string[]).includes(str("status")) ? str("status") : str("status") === "all" ? "all" : "active";
  const type = (EXCEPTION_TYPES as readonly string[]).includes(str("type")) ? str("type") : "";
  const priority = (PRIORITIES as readonly string[]).includes(str("priority")) ? str("priority") : "";
  const assignee = str("assignee");
  const selected = /^[0-9a-f-]{36}$/i.test(str("id")) ? str("id") : "";
  const page = Math.max(1, Number(str("page")) || 1);

  const db = await supabaseServer();
  const settings = await getAppSettings();
  let query = db
    .from("exceptions")
    .select("id, type, priority, status, title, details, assignee_id, follow_up_at, opened_at, resolved_at, resolution_reason, is_auto, shipment:shipments!inner(id, awb, order_no, current_status, ship_to_name, ship_to_city, courier:couriers(name))", { count: "exact" });
  if (status === "active") query = query.neq("status", "RESOLVED");
  else if (status !== "all") query = query.eq("status", status as (typeof STATUSES)[number]);
  if (type) query = query.eq("type", type as ExceptionType);
  if (priority) query = query.eq("priority", priority as (typeof PRIORITIES)[number]);
  if (assignee === "me") query = query.eq("assignee_id", user.id);
  else if (assignee === "none") query = query.is("assignee_id", null);
  else if (/^[0-9a-f-]{36}$/i.test(assignee)) query = query.eq("assignee_id", assignee);

  const [{ data: rows, count }, { data: counts }, { data: people }, selectedRow] = await Promise.all([
    query.order("status").order("priority").order("opened_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1),
    db.from("exceptions").select("type, status, priority").neq("status", "RESOLVED").limit(10000),
    db.from("profiles").select("id, full_name, email, role, is_active").eq("is_active", true).order("full_name"),
    selected
      ? db
          .from("exceptions")
          .select("*, shipment:shipments(id, awb, order_no, current_status, ship_to_name, ship_to_phone, ship_to_city, edd, last_location, courier:couriers(name)), notes:exception_notes(id, body, author_id, created_at)")
          .eq("id", selected)
          .order("created_at", { referencedTable: "exception_notes", ascending: true })
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const names = new Map((people ?? []).map((p) => [p.id, p.full_name || p.email]));
  const byType = new Map<string, number>();
  let critical = 0;
  let unassignedOpen = 0;
  for (const c of counts ?? []) {
    byType.set(c.type, (byType.get(c.type) ?? 0) + 1);
    if (c.priority === "CRITICAL") critical++;
  }
  for (const r of rows ?? []) if (!r.assignee_id && r.status === "OPEN") unassignedOpen++;
  const total = counts?.length ?? 0;
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE));
  const href = (over: Record<string, string | null>) => {
    const u = new URLSearchParams();
    const cur: Record<string, string> = { status: status === "active" ? "" : status, type, priority, assignee, id: selected, page: page > 1 ? String(page) : "" };
    for (const [k, v] of Object.entries({ ...cur, ...over })) if (v) u.set(k, v);
    return `/exceptions?${u}`;
  };
  const canWork = can(user.role, "exceptions.work");
  const ex = selectedRow.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Exceptions"
        description="Shipments that need attention: raised automatically every 30 minutes, or reported by your team."
        actions={canWork ? <ScanNowButton /> : null}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        {EXCEPTION_TYPES.map((t) => (
          <Link
            key={t}
            href={href({ type: type === t ? null : t, page: null, id: null })}
            className={clsx("rounded-xl border bg-white p-3 shadow-sm hover:border-brand-100", type === t ? "border-brand ring-1 ring-brand" : "border-slate-200")}
          >
            <p className="truncate text-xs font-medium text-slate-500">{TYPE_LABELS[t]}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{byType.get(t) ?? 0}</p>
          </Link>
        ))}
      </div>
      <p className="text-sm text-slate-600">
        <strong>{total}</strong> unresolved · <span className="text-red-700">{critical} critical</span>
        {canWork ? (
          <>
            {" · "}
            <Link href={href({ assignee: "me", page: null })} className="text-brand hover:underline">
              Assigned to me
            </Link>
            {" · "}
            <Link href={href({ assignee: "none", status: "OPEN", page: null })} className="text-brand hover:underline">
              Unassigned
            </Link>
          </>
        ) : null}
      </p>

      <form className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <select name="status" defaultValue={status === "active" ? "" : status} className={inputClasses} aria-label="Status">
          <option value="">Open + in progress</option>
          <option value="OPEN">Open</option>
          <option value="IN_PROGRESS">In progress</option>
          <option value="RESOLVED">Resolved</option>
          <option value="all">All</option>
        </select>
        <select name="type" defaultValue={type} className={inputClasses} aria-label="Type">
          <option value="">All types</option>
          {EXCEPTION_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <select name="priority" defaultValue={priority} className={inputClasses} aria-label="Priority">
          <option value="">Any priority</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p.charAt(0) + p.slice(1).toLowerCase()}
            </option>
          ))}
        </select>
        <select name="assignee" defaultValue={assignee} className={inputClasses} aria-label="Assignee">
          <option value="">Anyone</option>
          <option value="me">Assigned to me</option>
          <option value="none">Unassigned</option>
          {(people ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.full_name || p.email}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <button className={buttonClasses.primary}>Filter</button>
          <Link href="/exceptions" className={buttonClasses.secondary}>
            Reset
          </Link>
        </div>
      </form>

      <div className={clsx("grid gap-6", ex ? "xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : "")}>
        <div className="min-w-0">
          {rows && rows.length ? (
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link href={href({ id: r.id })} className={clsx("block px-4 py-3 hover:bg-slate-50", r.id === selected && "bg-brand-50/60")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={clsx("rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase", PRIORITY_CLASS[r.priority])}>{r.priority.toLowerCase()}</span>
                      <span className="text-sm font-medium text-slate-900">{TYPE_LABELS[r.type as ExceptionType]}</span>
                      <span className="text-xs text-slate-500">· {r.shipment.awb ?? r.shipment.order_no}</span>
                      <span className={clsx("ml-auto rounded-full px-2 py-0.5 text-xs", r.status === "RESOLVED" ? "bg-slate-100 text-slate-600" : r.status === "IN_PROGRESS" ? "bg-blue-50 text-blue-700" : "bg-amber-50 text-amber-800")}>
                        {STATUS_LABEL[r.status]}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-sm text-slate-600">{r.details ?? r.title}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {r.shipment.courier?.name ?? "—"} · {[r.shipment.ship_to_name, r.shipment.ship_to_city].filter(Boolean).join(", ")} · opened {formatDate(r.opened_at, settings.timezone)}
                      {r.assignee_id ? ` · ${names.get(r.assignee_id) ?? "someone"}` : " · unassigned"}
                      {r.follow_up_at && r.status !== "RESOLVED" ? ` · follow up ${formatDate(r.follow_up_at, settings.timezone)}` : ""}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={status === "active" && !type && !priority && !assignee ? "No open exceptions" : "No exceptions match these filters"}>
              {status === "active" ? "Problems are detected automatically: delays, missing scans, failed deliveries, returns and lost or damaged parcels show up here." : null}
            </EmptyState>
          )}
          {pages > 1 ? (
            <nav className="mt-4 flex items-center justify-between text-sm text-slate-600" aria-label="Pagination">
              <span>
                Page {page} of {pages}
              </span>
              <div className="flex gap-2">
                {page > 1 ? <Link href={href({ page: String(page - 1) })} className={buttonClasses.secondary}>Previous</Link> : null}
                {page < pages ? <Link href={href({ page: String(page + 1) })} className={buttonClasses.secondary}>Next</Link> : null}
              </div>
            </nav>
          ) : null}
          {unassignedOpen > 0 && canWork ? <p className="mt-2 text-xs text-slate-500">{unassignedOpen} on this page are unassigned: open one to take it.</p> : null}
        </div>

        {ex ? (
          <Card
            title={TYPE_LABELS[ex.type as ExceptionType]}
            actions={
              <Link href={href({ id: null })} className="text-xs text-slate-500 hover:text-slate-800">
                Close
              </Link>
            }
          >
            <div className="space-y-4">
              {ex.shipment ? (
                <div className="rounded-lg bg-slate-50 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/shipments/${ex.shipment.id}`} className="font-medium text-brand-700 hover:underline">
                      {ex.shipment.awb ?? ex.shipment.order_no}
                    </Link>
                    <StatusBadge status={ex.shipment.current_status as NormalizedStatus} />
                  </div>
                  <p className="mt-1 text-slate-600">
                    {ex.shipment.courier?.name ?? "—"} · Order {ex.shipment.order_no}
                    {ex.shipment.edd ? ` · EDD ${formatDate(ex.shipment.edd, "UTC")}` : ""}
                  </p>
                  <p className="text-slate-600">
                    {[ex.shipment.ship_to_name, ex.shipment.ship_to_phone, ex.shipment.ship_to_city].filter(Boolean).join(" · ")}
                  </p>
                  {ex.shipment.last_location ? <p className="text-xs text-slate-500">Last seen: {ex.shipment.last_location}</p> : null}
                </div>
              ) : null}
              <p className="text-sm text-slate-700">{ex.details ?? ex.title}</p>
              <p className="text-xs text-slate-500">
                {ex.is_auto ? "Raised automatically" : "Reported by the team"} {formatDateTime(ex.opened_at, settings.timezone)}
                {ex.resolved_at ? ` · resolved ${formatDateTime(ex.resolved_at, settings.timezone)}${ex.resolved_by ? ` by ${names.get(ex.resolved_by) ?? "someone"}` : ""}` : ""}
              </p>
              {ex.resolution_reason ? (
                <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
                  {ex.resolution_reason}
                  {ex.resolution_note ? `: ${ex.resolution_note}` : ""}
                </p>
              ) : null}
              <ExceptionEditor
                key={ex.id}
                exception={{
                  id: ex.id,
                  status: ex.status,
                  priority: ex.priority,
                  assignee_id: ex.assignee_id,
                  follow_up: ex.follow_up_at ? ex.follow_up_at.slice(0, 10) : "",
                  resolution_reason: ex.resolution_reason ?? "",
                  resolution_note: ex.resolution_note ?? "",
                }}
                people={(people ?? []).filter((p) => p.role !== "management").map((p) => ({ id: p.id, name: p.full_name || p.email }))}
                meId={user.id}
                canWork={canWork}
                notes={(ex.notes ?? []).map((n) => ({ id: n.id, body: n.body, author: n.author_id ? (names.get(n.author_id) ?? "Former user") : "System", when: formatDateTime(n.created_at, settings.timezone) }))}
              />
            </div>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
