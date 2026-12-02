import type { Metadata } from "next";
import { appUrl } from "@/lib/app-url";
import type { ReactNode } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { BOOKING_FIELDS, missingBookingFields } from "@/lib/couriers/booking-fields";
import { carrierBrand, carrierNamePattern } from "@/lib/couriers/carrier";
import { CONNECTION_META, connectionState, type ConnectionState } from "@/lib/couriers/connection";
import { getCourierEnvStatus, type CourierEnvStatus } from "@/lib/couriers/env";
import { createConfiguredAdapter, findCourierDefinition, listCourierDefinitions } from "@/lib/couriers/registry";
import { formatDateTime } from "@/lib/format";
import { TONE_CLASSES } from "@/lib/status";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { BookingSettingsForm, CopyField, EnableToggle, ImportNowButton, SyncNowButton } from "./courier-ui";
import { IMPORT_METHODS } from "@/server/imports/run";
import { buttonClasses } from "@/components/ui";
import { TestConnectionButton } from "./test-connection-button";

export const metadata: Metadata = { title: "Couriers" };
export const maxDuration = 60;

const RANGES = { "30": 30, "90": 90, "365": 365 } as const;
const SOURCE_LABEL: Record<string, string> = { shipway: "from Shipway", delhivery: "from Delhivery", ekart: "from Ekart", report: "from report uploads", awb_list: "from AWB lists", spreadsheet: "from spreadsheets", manual: "added by hand", demo: "demo" };
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");

const WEBHOOK_NOTES: Record<string, string> = {
  ekart: "Registered through Ekart's webhook API. Requests are stored; they're applied once Ekart's signing method is confirmed.",
  delhivery: "Set up by Delhivery's integration team (lastmile-integration@delhivery.com): ask them to send the header Authorization: Bearer <DELHIVERY_WEBHOOK_SECRET>.",
  shipway: "Add it in Shipway → Track → Tracking Webhooks with ?token=<value of SHIPWAY_WEBHOOK_SECRET> at the end (a paid Shipway add-on). Without it, polling keeps tracking current.",
};

export default async function Page({ searchParams }: PageProps<"/couriers">) {
  await requirePagePermission("couriers.manage");
  const sp = await searchParams;
  const rangeKey = typeof sp.range === "string" && sp.range in RANGES ? (sp.range as keyof typeof RANGES) : "90";
  const days = RANGES[rangeKey];
  const [{ timezone }, supabase] = await Promise.all([getAppSettings(), supabaseServer()]);
  const { data: couriers, error } = await supabase
    .from("couriers")
    .select("id, code, name, adapter_key, is_enabled, settings, last_sync_at, last_success_at, last_error, last_error_at")
    .order("name");
  if (error) throw new Error(`Loading couriers failed: ${error.message}`);
  const range = periodFor(days);
  const [{ data: runs }, { data: perf }, { data: perfState }, counts] = await Promise.all([
    supabase.from("sync_runs").select("courier_id, kind, started_at, ok, processed, failed, error, imported, updated, details").order("started_at", { ascending: false }).limit(300),
    supabase.rpc("courier_performance", { from_ts: range.from, to_ts: range.to, by_state: false }),
    supabase.rpc("courier_performance", { from_ts: range.from, to_ts: range.to, by_state: true }),
    Promise.all(
      (couriers ?? []).map(async (c) => {
        // Same rule as the Shipments courier filter: tracked with it, booked through it, or carried by it.
        const like = carrierNamePattern(carrierBrand(c.name) ?? c.name);
        const mine = [`courier_id.eq.${c.id}`, `aggregator_courier_id.eq.${c.id}`, ...(like ? [`carrier_name.ilike.${like}`] : [])].join(",");
        const [all, active, via] = await Promise.all([
          supabase.from("shipments").select("id", { count: "exact", head: true }).or(mine),
          supabase.from("shipments").select("id", { count: "exact", head: true }).or(mine).not("current_status", "in", "(DELIVERED,RTO_DELIVERED,CANCELLED)"),
          like ? supabase.from("shipments").select("id", { count: "exact", head: true }).ilike("carrier_name", like.slice(1, -1).replace("*", "%")).neq("courier_id", c.id) : Promise.resolve({ count: 0 }),
        ]);
        return [c.id, { all: all.count ?? 0, active: active.count ?? 0, via: via.count ?? 0 }] as const;
      }),
    ),
  ]);
  const countBy = new Map(counts);
  // Shipments per courier by where they came from (import source).
  const { data: sources } = await supabase.from("shipments").select("courier_id, aggregator_courier_id, source").eq("is_demo", false).limit(50000);
  const sourceCounts = new Map<string, Record<string, number>>();
  for (const s of sources ?? []) {
    for (const id of [s.courier_id, s.aggregator_courier_id]) {
      if (!id) continue;
      const m = sourceCounts.get(id) ?? {};
      m[s.source] = (m[s.source] ?? 0) + 1;
      sourceCounts.set(id, m);
    }
  }
  const base = appUrl();

  const rows = (couriers ?? []).map((c) => {
    const def = findCourierDefinition(c.adapter_key);
    const env = def ? getCourierEnvStatus(def) : null;
    const state = connectionState({ registered: !!def, envConfigured: env?.configured ?? false, lastSuccessAt: c.last_success_at, lastErrorAt: c.last_error_at });
    let canBook = false;
    if (def && env?.configured) {
      try {
        canBook = createConfiguredAdapter(c.adapter_key, (c.settings ?? {}) as Record<string, unknown>).capabilities.createShipment;
      } catch {
        canBook = false;
      }
    }
    const defaults = (((c.settings ?? {}) as Record<string, unknown>).create_defaults ?? {}) as Record<string, unknown>;
    const fields = BOOKING_FIELDS[c.adapter_key] ?? [];
    const known = new Set(fields.map((f) => f.key));
    const extra = Object.fromEntries(Object.entries(defaults).filter(([k]) => !known.has(k)));
    return {
      ...c,
      def,
      env,
      state,
      canBook,
      defaults,
      fields,
      extra: Object.keys(extra).length ? JSON.stringify(extra) : "",
      missing: missingBookingFields(c.adapter_key, defaults),
      runs: (runs ?? []).filter((r) => r.courier_id === c.id && r.kind !== "IMPORT").slice(0, 6),
      imports: (runs ?? []).filter((r) => r.courier_id === c.id && r.kind === "IMPORT").slice(0, 8),
      method: IMPORT_METHODS[c.adapter_key] ?? null,
      bySource: sourceCounts.get(c.id) ?? {},
      count: countBy.get(c.id) ?? { all: 0, active: 0, via: 0 },
    };
  });

  const integrations = listCourierDefinitions().map((def) => ({ def, env: getCourierEnvStatus(def) }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Couriers"
        description="Connection status, syncing, webhooks, booking settings and performance per courier. A courier is enabled only when its environment variables are set (.env.local for development, Vercel for production)."
      />

      {rows.length === 0 ? (
        <EmptyState title="No couriers yet">Couriers are added with a database migration when an integration is built.</EmptyState>
      ) : (
        <ul className="space-y-4">
          {rows.map((c) => (
            <li key={c.id} className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-900">{c.name}</span>
                    <span className="text-xs text-slate-500">{c.code}</span>
                    {c.def?.simulated ? <Tag>Simulated data</Tag> : null}
                    {!c.is_enabled ? <Tag>Switched off</Tag> : null}
                    {c.canBook ? <Tag>Can book via API</Tag> : null}
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    <Link href={`/shipments?courier=${c.id}`} className="text-brand hover:underline">
                      {c.count.all} shipment{c.count.all === 1 ? "" : "s"}
                    </Link>{" "}
                    · {c.count.active} active
                    {c.count.via ? <> · {c.count.via} booked through an aggregator</> : null} · Integration: {c.def ? c.def.displayName : <code className="text-red-700">{c.adapter_key}</code>}
                  </p>
                  <Problem state={c.state} env={c.env} lastError={c.last_error} registered={!!c.def} />
                </div>
                <div className="flex shrink-0 flex-col gap-1 text-sm sm:items-end">
                  {c.def?.simulated && c.state === "connected" ? <ConnectionBadge state="not_configured" label="Simulated" /> : <ConnectionBadge state={c.state} />}
                  <span className="text-slate-500">Last sync: {c.last_sync_at ? formatDateTime(c.last_sync_at, timezone) : "never"}</span>
                  {c.last_success_at ? <span className="text-xs text-slate-400">Last success: {formatDateTime(c.last_success_at, timezone)}</span> : null}
                  <div className="mt-1 flex flex-wrap gap-2 sm:justify-end">
                    <TestConnectionButton courierId={c.id} disabled={!c.def || !c.env?.configured} />
                    <SyncNowButton courierId={c.id} disabled={!c.def || !c.env?.configured || !c.is_enabled} />
                    <EnableToggle courierId={c.id} enabled={c.is_enabled} />
                  </div>
                </div>
              </div>
              {c.method ? (
                <div className="space-y-3 border-t border-slate-100 bg-slate-50/60 p-4 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 max-w-3xl">
                      <p className="font-medium text-slate-900">
                        Import: <span className="font-normal">{c.method.method}</span>
                      </p>
                      <p className="text-slate-600">{c.method.summary}</p>
                      <p className="mt-1 text-xs text-slate-500">{c.method.detail}</p>
                      {Object.keys(c.bySource).length ? (
                        <p className="mt-1 text-xs text-slate-500">
                          In the app: {Object.entries(c.bySource).map(([k, n]) => `${n} ${SOURCE_LABEL[k] ?? k}`).join(" · ")}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-col gap-2">
                      {c.adapter_key === "shipway" || c.adapter_key === "ekart" ? <ImportNowButton courierId={c.id} disabled={!c.def || !c.env?.configured || !c.is_enabled} /> : null}
                      <Link href={`/couriers/${c.id}/report`} className={clsx(buttonClasses.secondary, "w-fit px-2.5 py-1.5 text-xs")}>
                        Upload {c.name} report
                      </Link>
                      <Link href="/shipments/new?tab=awb" className="text-xs text-brand hover:underline">
                        Paste a list of AWBs
                      </Link>
                      <Link href={`/couriers/${c.id}/rate-card`} className="text-xs text-brand hover:underline">
                        Rate card (price fallback)
                      </Link>
                      {/* None of the three couriers documents a wallet / balance API (checked 2026-12-01). */}
                      <span className="text-xs text-slate-500">Wallet balance: not available through {c.name}&apos;s API</span>
                    </div>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-700">
                      Import log{c.imports[0] ? ` · last import ${formatDateTime(c.imports[0].started_at, timezone)}: ${c.imports[0].imported} new, ${c.imports[0].updated} updated` : ": no imports yet"}
                    </p>
                    {c.imports.length ? (
                      <ul className="mt-1 space-y-0.5 text-xs">
                        {c.imports.map((r, i) => (
                          <li key={i} className="flex gap-2">
                            <span className={clsx("mt-1 size-1.5 shrink-0 rounded-full", r.ok ? "bg-green-500" : "bg-red-500")} aria-hidden />
                            <span className="text-slate-600">
                              {formatDateTime(r.started_at, timezone)} · {r.imported} new · {r.updated} updated
                              {(r.details as { via?: string } | null)?.via ? ` · ${(r.details as { via?: string }).via}` : ""}
                              {r.error ? <span className="block text-red-600 [overflow-wrap:anywhere]">{r.error}</span> : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <div className="grid gap-4 border-t border-slate-100 p-4 lg:grid-cols-2">
                <div className="min-w-0 space-y-2 text-sm">
                  <p className="font-medium text-slate-900">Webhook URL</p>
                  <CopyField value={`${base}/api/webhooks/${c.code}`} label="webhook URL" />
                  {WEBHOOK_NOTES[c.adapter_key] ? <p className="text-xs text-slate-500">{WEBHOOK_NOTES[c.adapter_key]}</p> : null}
                  <p className="pt-2 font-medium text-slate-900">Recent syncs</p>
                  {c.runs.length ? (
                    <ul className="space-y-1 text-xs">
                      {c.runs.map((r, i) => (
                        <li key={i} className="flex gap-2">
                          <span className={clsx("mt-1 size-1.5 shrink-0 rounded-full", r.ok ? "bg-green-500" : "bg-red-500")} aria-hidden />
                          <span className="text-slate-600">
                            {formatDateTime(r.started_at, timezone)} · {r.kind.toLowerCase()}
                            {r.processed ? ` · ${r.processed} processed` : ""}
                            {r.failed ? ` · ${r.failed} failed` : ""}
                            {r.error ? <span className="block text-red-600 [overflow-wrap:anywhere]">{r.error}</span> : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">No syncs recorded yet. They appear after the next scheduled poll, Sync now or Test connection.</p>
                  )}
                </div>
                {c.fields.length ? (
                  <details className="min-w-0 text-sm" open={c.canBook && c.missing.length > 0}>
                    <summary className="cursor-pointer font-medium text-slate-900">
                      Booking settings{" "}
                      {c.missing.length ? (
                        <span className="text-xs font-normal text-amber-700">(needed to book: {c.missing.join(", ")})</span>
                      ) : (
                        <span className="text-xs font-normal text-green-700">(complete)</span>
                      )}
                    </summary>
                    <div className="mt-2">
                      <BookingSettingsForm courierId={c.id} code={c.adapter_key} fields={c.fields} values={c.defaults} extra={c.extra} />
                    </div>
                  </details>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Card
        title={`Courier performance (last ${days} days)`}
        actions={
          <div className="flex gap-1 text-xs">
            {Object.keys(RANGES).map((k) => (
              <Link key={k} href={`/couriers?range=${k}`} className={clsx("rounded px-2 py-1", k === rangeKey ? "bg-brand-50 font-medium text-brand-700" : "text-slate-500 hover:bg-slate-100")}>
                {k} days
              </Link>
            ))}
          </div>
        }
      >
        {perf && perf.length ? (
          <div className="space-y-6">
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Courier</th>
                    <th className="py-2 pr-4 text-right">Shipments</th>
                    <th className="py-2 pr-4 text-right">Delivered</th>
                    <th className="py-2 pr-4 text-right" title="Delivered on or before the expected date">
                      On-time %
                    </th>
                    <th className="py-2 pr-4 text-right">Avg transit (days)</th>
                    <th className="py-2 pr-4 text-right" title="Returned to origin">
                      RTO %
                    </th>
                    <th className="py-2 pr-4 text-right" title="At least one failed delivery attempt">
                      NDR %
                    </th>
                    <th className="py-2 pr-4 text-right">Delayed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {perf.map((p) => (
                    <tr key={p.courier_id}>
                      <td className="py-2 pr-4 font-medium text-slate-900">{p.courier_name}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{p.total}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{p.delivered}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{pct(Number(p.on_time), Number(p.delivered_with_edd))}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{p.avg_transit_days ?? "—"}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{pct(Number(p.rto), Number(p.total))}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{pct(Number(p.ndr), Number(p.total))}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{p.delayed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <p className="mb-2 text-sm font-medium text-slate-900">By region (top states per courier)</p>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {perf.map((p) => {
                  const states = (perfState ?? [])
                    .filter((s) => s.courier_id === p.courier_id)
                    .sort((a, b) => Number(b.total) - Number(a.total))
                    .slice(0, 8);
                  return (
                    <div key={p.courier_id} className="rounded-lg border border-slate-200 p-3">
                      <p className="mb-1 text-sm font-medium text-slate-900">{p.courier_name}</p>
                      <table className="w-full text-xs">
                        <thead className="text-slate-500">
                          <tr>
                            <th className="py-1 text-left">State</th>
                            <th className="py-1 text-right">Ships</th>
                            <th className="py-1 text-right">On-time</th>
                            <th className="py-1 text-right">RTO</th>
                            <th className="py-1 text-right">Days</th>
                          </tr>
                        </thead>
                        <tbody>
                          {states.map((s) => (
                            <tr key={s.state ?? "-"}>
                              <td className="py-0.5">{s.state}</td>
                              <td className="py-0.5 text-right tabular-nums">{s.total}</td>
                              <td className="py-0.5 text-right tabular-nums">{pct(Number(s.on_time), Number(s.delivered_with_edd))}</td>
                              <td className="py-0.5 text-right tabular-nums">{pct(Number(s.rto), Number(s.total))}</td>
                              <td className="py-0.5 text-right tabular-nums">{s.avg_transit_days ?? "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-500">No shipments in this period yet: performance appears once shipments are delivered.</p>
        )}
      </Card>

      <Card title="Available integrations">
        <p className="mb-4 text-sm text-slate-500">Environment variables each integration reads. Only names are shown, never values.</p>
        <ul className="space-y-4">
          {integrations.map(({ def, env }) => (
            <li key={def.key}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium text-slate-900">{def.displayName}</span>
                <code className="text-xs text-slate-500">{def.key}</code>
                {def.simulated ? (
                  <ConnectionBadge state="not_configured" label="Simulated" />
                ) : (
                  <ConnectionBadge state={env.configured ? "connected" : "not_configured"} label={env.configured ? "Ready" : undefined} />
                )}
              </div>
              {env.variables.length === 0 ? (
                <p className="mt-1 text-sm text-slate-500">No environment variables needed.</p>
              ) : (
                <ul className="mt-2 flex flex-wrap gap-2">
                  {env.variables.map((v) => (
                    <li
                      key={v.name}
                      className={clsx(
                        "rounded-md px-2 py-1 font-mono text-xs ring-1 ring-inset",
                        v.set ? "bg-emerald-50 text-emerald-800 ring-emerald-600/20" : "bg-slate-50 text-slate-600 ring-slate-300",
                      )}
                    >
                      {v.name} {v.set ? "✓ set" : "not set"}
                      {v.required ? "" : " (optional)"}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/** The last `days` days up to tomorrow (so today's shipments are included). */
function periodFor(days: number, now = Date.now()) {
  return { from: new Date(now - days * 86_400_000).toISOString(), to: new Date(now + 86_400_000).toISOString() };
}

function ConnectionBadge({ state, label }: { state: ConnectionState; label?: string }) {
  const meta = CONNECTION_META[state];
  const tone = TONE_CLASSES[meta.tone];
  return (
    <span className={clsx("inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", tone.badge)}>
      <span className={clsx("size-1.5 rounded-full", tone.dot)} aria-hidden />
      {label ?? meta.label}
    </span>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{children}</span>;
}

function Problem({ state, env, lastError, registered }: { state: ConnectionState; env: CourierEnvStatus | null; lastError: string | null; registered: boolean }) {
  if (state === "connected") return null;
  let text: string;
  if (!registered) text = "No integration with this key is registered in src/lib/couriers/registered.ts.";
  else if (state === "not_configured" && env) {
    text = [env.missing.length ? `Missing: ${env.missing.join(", ")}` : "", env.invalid.length ? `Invalid: ${env.invalid.join(", ")}` : ""].filter(Boolean).join(" · ");
  } else text = lastError ?? "The last sync failed.";
  return <p className={clsx("mt-1 text-sm [overflow-wrap:anywhere]", state === "error" ? "text-red-700" : "text-slate-600")}>{text}</p>;
}
