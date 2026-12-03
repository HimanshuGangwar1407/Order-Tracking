import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Card, DefinitionList, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { SHOPIFY_API_VERSION, SHOPIFY_ENV_NAMES, SHOPIFY_SCOPES, shopifyEnvStatus } from "@/lib/shopify/config";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { webhookUrl } from "@/server/shopify/setup";
import { ShopifyControls } from "./shopify-ui";

export const metadata: Metadata = { title: "Shopify" };
// Sync now / first import read several pages from Shopify.
export const maxDuration = 60;

export default async function ShopifySettingsPage() {
  await requirePagePermission("settings.manage");
  const db = await supabaseServer();
  const [{ data: state }, { data: log }, { count: orders }, settings] = await Promise.all([
    db.from("shopify_state").select("*").maybeSingle(),
    db.from("shopify_sync_log").select("id, kind, topic, ok, message, orders, created_at").order("created_at", { ascending: false }).limit(60),
    db.from("shopify_orders").select("id", { count: "exact", head: true }),
    getAppSettings(),
  ]);
  const tz = settings.timezone;
  const env = shopifyEnvStatus();
  const connected = env.configured && Boolean(state?.shop_name);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shopify"
        description={
          <>
            Orders and customer details from your Shopify store. Set-up steps: <code>SHOPIFY_SETUP.md</code> in the project.{" "}
            <Link href="/shopify-orders" className="text-brand underline">
              Open Shopify Orders
            </Link>
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Connection">
          <div className="mb-4 flex items-center gap-2">
            <span className={clsx("size-2.5 rounded-full", connected ? "bg-green-500" : env.configured ? "bg-amber-500" : "bg-slate-400")} aria-hidden />
            <span className="font-medium text-slate-900">{connected ? "Connected" : env.configured ? "Credentials set: press Test connection" : "Not connected"}</span>
          </div>
          <DefinitionList
            items={[
              ["Store", state?.shop_name ? `${state.shop_name} (${state.shop_domain})` : "—"],
              ["Sign-in", env.mode === "client_credentials" ? "Dev Dashboard app (client ID + secret)" : env.mode === "admin_token" ? "Admin API access token" : "—"],
              ["Last sync", state?.last_sync_at ? `${formatDateTime(state.last_sync_at, tz)} · ${state.last_sync_ok ? "OK" : "failed"}` : "never"],
              ["Last error", state?.last_error ?? "—"],
              ["First import", state?.initial_import_done_at ? `done ${formatDateTime(state.initial_import_done_at, tz)} (last ${state.initial_import_days} days)` : state?.initial_import_days ? `running (last ${state.initial_import_days} days); continues every 15 minutes` : "not started"],
              ["Orders in the app", String(orders ?? 0)],
              ["Webhooks", state?.webhooks_registered_at ? `registered ${formatDateTime(state.webhooks_registered_at, tz)}` : "not registered yet"],
              ["Webhook address", <code key="u" className="break-all text-xs">{webhookUrl()}</code>],
              ["API version", SHOPIFY_API_VERSION],
            ]}
          />
          {env.missing.length || env.problem ? (
            <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {env.problem ?? (
                <>
                  Missing environment variables: {env.missing.map((m) => <code key={m} className="mr-1 inline-block break-all">{m}</code>)}. Add them in Vercel (Production + Preview) and <code>.env.local</code>, then redeploy.
                </>
              )}
            </p>
          ) : null}
        </Card>
        <Card title="Actions">
          <ShopifyControls configured={env.configured} importDone={Boolean(state?.initial_import_done_at)} importDays={state?.initial_import_days ?? null} />
          <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
            <p>
              Variables (names only): {Object.values(SHOPIFY_ENV_NAMES).map((n) => <code key={n} className="mr-1 inline-block break-all">{n}</code>)}
            </p>
            <p className="mt-1">Scopes the app needs: {SHOPIFY_SCOPES.join(", ")} (plus read_all_orders for orders older than 60 days).</p>
          </div>
        </Card>
      </div>

      <Card title="Sync and webhook log">
        {log?.length ? (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2 pr-3">What</th>
                  <th className="py-2 pr-3">Result</th>
                  <th className="py-2 pr-3 text-right">Orders</th>
                  <th className="py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {log.map((l) => (
                  <tr key={l.id} className="align-top">
                    <td className="whitespace-nowrap py-2 pr-3 text-xs text-slate-600">{formatDateTime(l.created_at, tz)}</td>
                    <td className="py-2 pr-3 text-xs">
                      {KIND[l.kind] ?? l.kind}
                      {l.topic ? <div className="text-slate-500">{l.topic}</div> : null}
                    </td>
                    <td className={clsx("py-2 pr-3 text-xs font-medium", l.ok ? "text-green-700" : "text-red-700")}>{l.ok ? "OK" : "Failed"}</td>
                    <td className="py-2 pr-3 text-right text-xs tabular-nums">{l.orders || ""}</td>
                    <td className="py-2 text-xs text-slate-700">{l.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">Nothing yet. Every sync, webhook and connection test is listed here.</p>
        )}
      </Card>
    </div>
  );
}

const KIND: Record<string, string> = {
  WEBHOOK: "Webhook",
  SYNC: "Sync now",
  CRON: "Scheduled sync",
  IMPORT: "First import",
  TEST: "Connection test",
  WEBHOOK_SETUP: "Webhook set-up",
  FULFILLMENT: "Tracking sent to Shopify",
};
