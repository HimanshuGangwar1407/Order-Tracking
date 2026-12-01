import type { Metadata } from "next";
import Link from "next/link";
import { Card, EmptyState, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { supabaseServer } from "@/lib/supabase/server";
import { auditChanges, describeAction } from "@/server/audit/changes";
import { requirePagePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Audit log" };

const PAGE = 50;
const ENTITIES = [
  "shipments", "shipment_items", "exceptions", "exception_notes", "shipment_notes", "cod_records", "rto_records",
  "proof_of_delivery", "couriers", "profiles", "app_settings", "sla_rules", "notification_templates", "notification_rules", "report_schedules",
];

export default async function AuditPage({ searchParams }: PageProps<"/audit">) {
  await requirePagePermission("audit.read");
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const entity = ENTITIES.includes(str("entity")) ? str("entity") : "";
  const actor = /^[0-9a-f-]{36}$/i.test(str("actor")) ? str("actor") : "";
  const from = /^\d{4}-\d{2}-\d{2}$/.test(str("from")) ? str("from") : "";
  const to = /^\d{4}-\d{2}-\d{2}$/.test(str("to")) ? str("to") : "";
  const q = str("q").slice(0, 60);
  const page = Math.max(1, Number(str("page")) || 1);

  const db = await supabaseServer();
  const settings = await getAppSettings();
  let query = db.from("audit_log").select("id, actor_id, actor_type, action, entity, entity_id, before, after, meta, created_at", { count: "exact" });
  if (entity) query = query.eq("entity", entity);
  if (actor) query = query.eq("actor_id", actor);
  if (from) query = query.gte("created_at", `${from}T00:00:00Z`);
  if (to) query = query.lte("created_at", `${to}T23:59:59Z`);
  if (q) query = query.or(`action.ilike.%${q.replace(/[%,()]/g, "")}%,entity_id.ilike.%${q.replace(/[%,()]/g, "")}%`);
  const [{ data: rows, count }, { data: people }] = await Promise.all([
    query.order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1),
    db.from("profiles").select("id, full_name, email").order("full_name"),
  ]);
  const names = new Map((people ?? []).map((p) => [p.id, p.full_name || p.email]));
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE));
  const href = (p: number) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ entity, actor, from, to, q })) if (v) u.set(k, v);
    u.set("page", String(p));
    return `/audit?${u}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Audit log" description="Every change made by a user, and app actions such as invites, exports and connection tests." />

      <form className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto_auto_auto]">
        <input name="q" defaultValue={q} placeholder="Action or record ID" className={inputClasses} aria-label="Search" />
        <select name="entity" defaultValue={entity} className={inputClasses} aria-label="Record type">
          <option value="">All records</option>
          {ENTITIES.map((e) => (
            <option key={e} value={e}>
              {e.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <select name="actor" defaultValue={actor} className={inputClasses} aria-label="User">
          <option value="">All users</option>
          {(people ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.full_name || p.email}
            </option>
          ))}
        </select>
        <input type="date" name="from" defaultValue={from} className={inputClasses} aria-label="From" />
        <input type="date" name="to" defaultValue={to} className={inputClasses} aria-label="To" />
        <div className="flex gap-2">
          <button className={buttonClasses.primary}>Filter</button>
          <Link href="/audit" className={buttonClasses.secondary}>
            Reset
          </Link>
        </div>
      </form>

      {rows && rows.length ? (
        <Card>
          <ul className="divide-y divide-slate-100">
            {rows.map((r) => {
              const changes = r.action === "update" ? auditChanges(r.before, r.after) : [];
              const link = r.entity === "shipments" && r.entity_id && r.action !== "delete" ? `/shipments/${r.entity_id}` : null;
              return (
                <li key={r.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-slate-900">
                      <strong>{r.actor_id ? (names.get(r.actor_id) ?? "Former user") : r.actor_type === "system" ? "System" : r.actor_type}</strong>{" "}
                      {describeAction(r.action, r.entity).toLowerCase()}
                      {r.entity_id ? (
                        link ? (
                          <>
                            {" "}
                            <Link href={link} className="font-mono text-xs text-brand hover:underline">
                              {r.entity_id.slice(0, 8)}
                            </Link>
                          </>
                        ) : (
                          <span className="font-mono text-xs text-slate-500"> {r.entity_id.slice(0, 8)}</span>
                        )
                      ) : null}
                    </p>
                    <time className="text-xs text-slate-500">{formatDateTime(r.created_at, settings.timezone)}</time>
                  </div>
                  {changes.length ? (
                    <ul className="mt-1 space-y-0.5 text-xs text-slate-600 [overflow-wrap:anywhere]">
                      {changes.map((c) => (
                        <li key={c.field}>
                          <span className="font-medium">{c.field.replace(/_/g, " ")}</span>: {c.from} → {c.to}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {r.meta && Object.keys(r.meta as object).length ? (
                    <p className="mt-1 text-xs text-slate-500 [overflow-wrap:anywhere]">{JSON.stringify(r.meta).slice(0, 200)}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {pages > 1 ? (
            <nav className="mt-4 flex items-center justify-between text-sm text-slate-600" aria-label="Pagination">
              <span>
                Page {page} of {pages} · {count} entries
              </span>
              <div className="flex gap-2">
                {page > 1 ? <Link href={href(page - 1)} className={buttonClasses.secondary}>Previous</Link> : null}
                {page < pages ? <Link href={href(page + 1)} className={buttonClasses.secondary}>Next</Link> : null}
              </div>
            </nav>
          ) : null}
        </Card>
      ) : (
        <EmptyState title="No audit entries match">Changes made in the app appear here as soon as someone edits a shipment, setting or user.</EmptyState>
      )}
    </div>
  );
}
