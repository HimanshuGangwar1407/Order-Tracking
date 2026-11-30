import type { Metadata } from "next";
import type { ReactNode } from "react";
import clsx from "clsx";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { CONNECTION_META, connectionState, type ConnectionState } from "@/lib/couriers/connection";
import { getCourierEnvStatus, type CourierEnvStatus } from "@/lib/couriers/env";
import { findCourierDefinition, listCourierDefinitions } from "@/lib/couriers/registry";
import { formatDateTime } from "@/lib/format";
import { TONE_CLASSES } from "@/lib/status";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { TestConnectionButton } from "./test-connection-button";

export const metadata: Metadata = { title: "Couriers" };

export default async function Page() {
  await requirePagePermission("couriers.manage");
  const [{ timezone }, supabase] = await Promise.all([getAppSettings(), supabaseServer()]);
  const { data: couriers, error } = await supabase
    .from("couriers")
    .select("id, code, name, adapter_key, is_enabled, last_sync_at, last_success_at, last_error, last_error_at")
    .order("name");
  if (error) throw new Error(`Loading couriers failed: ${error.message}`);

  const rows = (couriers ?? []).map((c) => {
    const def = findCourierDefinition(c.adapter_key);
    const env = def ? getCourierEnvStatus(def) : null;
    const state = connectionState({
      registered: !!def,
      envConfigured: env?.configured ?? false,
      lastSuccessAt: c.last_success_at,
      lastErrorAt: c.last_error_at,
    });
    return { ...c, def, env, state };
  });

  const integrations = listCourierDefinitions().map((def) => ({ def, env: getCourierEnvStatus(def) }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Couriers"
        description="A courier is enabled only when its environment variables are set (in .env.local for development, Vercel Environment Variables for production)."
      />

      {rows.length === 0 ? (
        <EmptyState title="No couriers yet">Run the seed script or add couriers to the database.</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          {rows.map((c) => (
            <li key={c.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-slate-900">{c.name}</span>
                  <span className="text-xs text-slate-500">{c.code}</span>
                  {c.def?.simulated ? <Tag>Simulated data</Tag> : null}
                  {!c.is_enabled ? <Tag>Switched off</Tag> : null}
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  Integration: {c.def ? c.def.displayName : <code className="text-red-700">{c.adapter_key}</code>}
                </p>
                <Problem state={c.state} env={c.env} lastError={c.last_error} registered={!!c.def} />
              </div>
              <div className="flex shrink-0 flex-col gap-1 text-sm sm:items-end">
                {c.def?.simulated && c.state === "connected" ? (
                  // Grey, not green: a simulated courier never talks to a real courier.
                  <ConnectionBadge state="not_configured" label="Simulated" />
                ) : (
                  <ConnectionBadge state={c.state} />
                )}
                <span className="text-slate-500">
                  Last sync: {c.last_sync_at ? formatDateTime(c.last_sync_at, timezone) : "never"}
                </span>
                {c.last_success_at ? (
                  <span className="text-xs text-slate-400">Last success: {formatDateTime(c.last_success_at, timezone)}</span>
                ) : null}
                <div className="mt-1">
                  <TestConnectionButton courierId={c.id} disabled={!c.def || !c.env?.configured} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Card title="Available integrations">
        <p className="mb-4 text-sm text-slate-500">
          Environment variables each integration reads. Only names are shown, never values.
        </p>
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

function ConnectionBadge({ state, label }: { state: ConnectionState; label?: string }) {
  const meta = CONNECTION_META[state];
  const tone = TONE_CLASSES[meta.tone];
  return (
    <span
      className={clsx(
        "inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        tone.badge,
      )}
    >
      <span className={clsx("size-1.5 rounded-full", tone.dot)} aria-hidden />
      {label ?? meta.label}
    </span>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{children}</span>;
}

function Problem({
  state,
  env,
  lastError,
  registered,
}: {
  state: ConnectionState;
  env: CourierEnvStatus | null;
  lastError: string | null;
  registered: boolean;
}) {
  if (state === "connected") return null;
  let text: string;
  if (!registered) text = "No integration with this key is registered in src/lib/couriers/registered.ts.";
  else if (state === "not_configured" && env) {
    text = [
      env.missing.length ? `Missing: ${env.missing.join(", ")}` : "",
      env.invalid.length ? `Invalid: ${env.invalid.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  } else text = lastError ?? "The last sync failed.";
  return <p className={clsx("mt-1 text-sm [overflow-wrap:anywhere]", state === "error" ? "text-red-700" : "text-slate-600")}>{text}</p>;
}
