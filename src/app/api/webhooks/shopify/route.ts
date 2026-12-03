import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { normalizeShopDomain, readShopifyConfig, webhookSigningSecret } from "@/lib/shopify/config";
import { fetchAndSaveOrder, logShopify, shopifyClient } from "@/server/shopify/sync";
import { isOrderTopic, verifyShopifyHmac, webhookOrderId } from "@/server/shopify/webhook";

/**
 * Shopify order webhooks (orders/create, orders/updated, orders/cancelled).
 * 1. The HMAC signature is checked on the raw body; anything unsigned or wrongly signed gets 401.
 * 2. Each delivery (X-Shopify-Webhook-Id) is handled once; repeats answer 200 without work.
 * 3. The order is read fresh from the Admin API and saved (idempotent on the Shopify order id),
 *    so webhooks and the backup sync store exactly the same data.
 * A failure answers 500 so Shopify retries; the 15-minute backup sync catches anything missed.
 */
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const raw = Buffer.from(await request.arrayBuffer());
  const db = supabaseAdmin();
  const topic = request.headers.get("x-shopify-topic");
  const hmac = request.headers.get("x-shopify-hmac-sha256");
  const deliveryId = request.headers.get("x-shopify-webhook-id");
  const shop = normalizeShopDomain(request.headers.get("x-shopify-shop-domain"));

  if (!verifyShopifyHmac(raw, hmac, webhookSigningSecret())) {
    await logShopify(db, { kind: "WEBHOOK", topic, ok: false, message: `Rejected: invalid or missing HMAC signature${shop ? ` (claimed shop ${shop})` : ""}` });
    return Response.json({ error: "invalid signature" }, { status: 401 });
  }
  const config = readShopifyConfig();
  // A store can have several *.myshopify.com names; Shopify signs webhooks with its permanent one
  // (saved by Test connection as shopify_state.shop_domain), which may differ from the env value.
  const known = config ? [config.domain, (await db.from("shopify_state").select("shop_domain").maybeSingle()).data?.shop_domain] : [];
  if (config && shop && !known.includes(shop)) {
    await logShopify(db, { kind: "WEBHOOK", topic, ok: false, message: `Rejected: webhook from another shop (${shop})` });
    return Response.json({ error: "unknown shop" }, { status: 401 });
  }
  if (!isOrderTopic(topic)) {
    await logShopify(db, { kind: "WEBHOOK", topic, ok: true, message: `Ignored topic ${topic ?? "(none)"}` });
    return Response.json({ ignored: true });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    await logShopify(db, { kind: "WEBHOOK", topic, ok: false, message: "Rejected: body is not JSON" });
    return Response.json({ error: "bad body" }, { status: 400 });
  }
  const orderId = webhookOrderId(body);
  if (!orderId) {
    await logShopify(db, { kind: "WEBHOOK", topic, ok: false, message: "Rejected: no order id in the body" });
    return Response.json({ error: "no order id" }, { status: 400 });
  }

  // Each delivery once. A delivery that failed before (no processed_at) is tried again.
  const key = deliveryId?.slice(0, 200) || `${topic}:${orderId}:${createdAt(body)}`;
  const { data: seen } = await db.from("shopify_webhook_deliveries").select("processed_at").eq("webhook_id", key).maybeSingle();
  if (seen?.processed_at) return Response.json({ duplicate: true });
  if (!seen) await db.from("shopify_webhook_deliveries").insert({ webhook_id: key, topic, shopify_id: orderId });

  try {
    const r = await fetchAndSaveOrder(db, shopifyClient(), orderId);
    await db.from("shopify_webhook_deliveries").update({ processed_at: new Date().toISOString(), error: null }).eq("webhook_id", key);
    const what = !r ? "not found in Shopify (deleted?)" : r.created ? "saved (new)" : r.changed ? "updated" : "unchanged";
    await logShopify(db, { kind: "WEBHOOK", topic, ok: true, message: `Order ${orderId}: ${what}`, orders: r?.changed ? 1 : 0 });
    return Response.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.from("shopify_webhook_deliveries").update({ error: message.slice(0, 500) }).eq("webhook_id", key);
    await logShopify(db, { kind: "WEBHOOK", topic, ok: false, message: `Order ${orderId}: ${message}` });
    return Response.json({ error: "processing failed" }, { status: 500 });
  }
}

function createdAt(body: unknown): string {
  const b = body as { updated_at?: unknown } | null;
  return typeof b?.updated_at === "string" ? b.updated_at : "";
}
