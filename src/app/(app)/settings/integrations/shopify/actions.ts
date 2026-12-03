"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { registerShopifyWebhooks, testShopifyConnection } from "@/server/shopify/setup";
import { startInitialImport, syncShopifyOrders } from "@/server/shopify/sync";

async function admin() {
  try {
    return await requirePermission("settings.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}
const NO = "Only administrators can manage the Shopify connection.";

export interface ShopifyActionResult {
  ok: boolean;
  message: string;
}

function done(r: ShopifyActionResult): ShopifyActionResult {
  revalidatePath("/settings/integrations/shopify");
  revalidatePath("/shopify-orders");
  return r;
}

/** Read-only: store name and granted scopes. */
export async function testConnectionAction(): Promise<ShopifyActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  const db = supabaseAdmin();
  const r = await testShopifyConnection(db);
  await audit(db, { actorId: user.id, action: "shopify.test_connection", entity: "shopify_state", meta: { ok: r.ok, missing: r.missingScopes ?? null } });
  return done({ ok: r.ok, message: r.allOrders === false ? `${r.message}. Orders older than 60 days need the read_all_orders scope.` : r.message });
}

export async function syncNowAction(): Promise<ShopifyActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  const db = supabaseAdmin();
  const r = await syncShopifyOrders(db, { kind: "SYNC", budgetMs: 45_000 });
  await audit(db, { actorId: user.id, action: "shopify.sync_now", entity: "shopify_state", meta: { ok: r.ok, created: r.created, updated: r.updated, pages: r.pages } });
  return done({ ok: r.ok, message: r.message });
}

export async function initialImportAction(days: unknown): Promise<ShopifyActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  const d = z.union([z.literal(7), z.literal(30), z.literal(90)]).safeParse(Number(days));
  if (!d.success) return { ok: false, message: "Choose 7, 30 or 90 days." };
  const db = supabaseAdmin();
  const r = await startInitialImport(db, d.data, { budgetMs: 45_000 });
  await audit(db, { actorId: user.id, action: "shopify.initial_import", entity: "shopify_state", meta: { days: d.data, ok: r.ok, created: r.created, complete: r.complete } });
  return done({ ok: r.ok, message: r.ok ? `First import (last ${d.data} days): ${r.message}` : r.message });
}

export async function registerWebhooksAction(): Promise<ShopifyActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  const db = supabaseAdmin();
  const r = await registerShopifyWebhooks(db);
  await audit(db, { actorId: user.id, action: "shopify.register_webhooks", entity: "shopify_state", meta: { ok: r.ok } });
  return done(r);
}
