import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isCronRequest } from "@/server/cron/auth";
import { importAll } from "@/server/imports/run";
import { shopifyEnvStatus } from "@/lib/shopify/config";
import { syncShopifyOrders } from "@/server/shopify/sync";

/**
 * Automatic shipment import from the courier accounts (Shipway listing with a resumable 90-day
 * backfill, Ekart webhook discoveries) and the Shopify order backup sync. pg_cron every 15 minutes (migration ..._import_cron),
 * or `npm run cron:import` locally. Protected by the x-cron-secret header.
 */
export const maxDuration = 120;

export async function POST(request: NextRequest) {
  if (!isCronRequest(request.headers)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    const db = supabaseAdmin();
    const withShopify = shopifyEnvStatus().configured;
    const results = await importAll(db, { budgetMs: withShopify ? 35_000 : 45_000 });
    // Shopify: orders created or updated since the last sync (webhooks are the fast path).
    const shopify = withShopify ? await syncShopifyOrders(db, { kind: "CRON", budgetMs: Math.max(10_000, 75_000 - (Date.now() - started)) }) : null;
    console.log("[cron] import-shipments", JSON.stringify({ results: results.map(({ courier, imported, updated, tracked, errors }) => ({ courier, imported, updated, tracked, errors: errors.length })), shopify: shopify && { ok: shopify.ok, created: shopify.created, updated: shopify.updated, pages: shopify.pages }, ms: Date.now() - started }));
    return Response.json({ results, shopify, ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[cron] import-shipments failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
