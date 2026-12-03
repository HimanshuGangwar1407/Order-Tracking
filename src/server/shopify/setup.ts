import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { appUrl } from "@/lib/app-url";
import type { ShopifyClient } from "@/lib/shopify/client";
import { SHOPIFY_SCOPES } from "@/lib/shopify/config";
import { ORDER_WEBHOOK_TOPICS, SHOP_QUERY, WEBHOOK_CREATE, WEBHOOKS_QUERY } from "@/lib/shopify/queries";
import { logShopify, shopifyClient } from "./sync";

type Db = SupabaseClient<Database>;

/** Scopes the app lacks ("write_x" also grants "read_x"). Pure: unit-tested. */
export function missingScopes(granted: string[], needed: readonly string[] = SHOPIFY_SCOPES): string[] {
  const has = new Set(granted);
  return needed.filter((s) => !has.has(s) && !(s.startsWith("read_") && has.has(`write_${s.slice(5)}`)));
}

export interface TestResult {
  ok: boolean;
  message: string;
  shopName?: string;
  missingScopes?: string[];
  allOrders?: boolean;
}

/** Read-only: the shop's name and the scopes the app was granted. */
export async function testShopifyConnection(db: Db, opts: { client?: ShopifyClient } = {}): Promise<TestResult> {
  let out: TestResult;
  try {
    const client = opts.client ?? shopifyClient();
    const data = await client.graphql<{ shop: { name: string; myshopifyDomain: string }; currentAppInstallation: { accessScopes: { handle: string }[] } }>(SHOP_QUERY);
    const granted = data.currentAppInstallation.accessScopes.map((s) => s.handle);
    const missing = missingScopes(granted);
    await db.from("shopify_state").update({ shop_name: data.shop.name, shop_domain: data.shop.myshopifyDomain }).eq("id", true);
    out = {
      ok: missing.length === 0,
      message: missing.length ? `Connected to ${data.shop.name}, but the app is missing these scopes: ${missing.join(", ")}` : `Connected to ${data.shop.name} (${data.shop.myshopifyDomain})`,
      shopName: data.shop.name,
      missingScopes: missing,
      allOrders: granted.includes("read_all_orders"),
    };
  } catch (e) {
    out = { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  await logShopify(db, { kind: "TEST", ok: out.ok, message: out.message, details: { missingScopes: out.missingScopes ?? null } });
  return out;
}

export function webhookUrl(): string {
  return `${appUrl()}/api/webhooks/shopify`;
}

/** Subscribe orders/create, orders/updated and orders/cancelled to our endpoint (only the missing ones). */
export async function registerShopifyWebhooks(db: Db, opts: { client?: ShopifyClient; uri?: string } = {}): Promise<{ ok: boolean; message: string }> {
  const uri = opts.uri ?? webhookUrl();
  let out: { ok: boolean; message: string };
  if (!/^https:\/\//.test(uri)) {
    out = { ok: false, message: `Webhooks need a public https address; this app runs at ${uri}. Register them from the live site.` };
  } else {
    try {
      const client = opts.client ?? shopifyClient();
      const existing = await client.graphql<{ webhookSubscriptions: { nodes: { id: string; topic: string; uri: string }[] } }>(WEBHOOKS_QUERY);
      const have = new Set(existing.webhookSubscriptions.nodes.filter((w) => w.uri === uri).map((w) => w.topic));
      const created: string[] = [];
      const errors: string[] = [];
      for (const topic of ORDER_WEBHOOK_TOPICS) {
        if (have.has(topic)) continue;
        const r = await client.graphql<{ webhookSubscriptionCreate: { webhookSubscription: { id: string } | null; userErrors: { message: string }[] } }>(WEBHOOK_CREATE, { topic, webhookSubscription: { uri } });
        const err = r.webhookSubscriptionCreate.userErrors[0]?.message;
        if (err) errors.push(`${topic}: ${err}`);
        else created.push(topic);
      }
      out = errors.length ? { ok: false, message: errors.join("; ") } : { ok: true, message: created.length ? `Registered ${created.join(", ")} → ${uri}` : `All order webhooks were already registered → ${uri}` };
      if (out.ok) await db.from("shopify_state").update({ webhooks_registered_at: new Date().toISOString() }).eq("id", true);
    } catch (e) {
      out = { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
  await logShopify(db, { kind: "WEBHOOK_SETUP", ok: out.ok, message: out.message });
  return out;
}
