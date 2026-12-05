"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { normalise } from "@/server/analytics/address";
import { analyticsSync } from "@/server/analytics/sync";
import { orderNumberFromReference } from "@/server/shopify/orders";
import { shopifyEnvStatus } from "@/lib/shopify/config";
import { syncShopifyOrders } from "@/server/shopify/sync";

async function admin() {
  try {
    return await requirePermission("settings.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}
const NO = "Only administrators can change matches.";
const id = z.uuid();

/** Save a person's decision on a shipment ↔ order link (manual: never overwritten by a sync). */
async function decide(shipmentId: string, orderId: string | null, status: "CONFIRMED" | "REJECTED", note: string): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  if (!id.safeParse(shipmentId).success || (orderId !== null && !id.safeParse(orderId).success)) return { ok: false, message: "Invalid request." };
  const db = supabaseAdmin();
  const { error } = await db.from("order_links").upsert({ shipment_id: shipmentId, shopify_order_id: orderId, method: "MANUAL", status, manual: true, note, decided_by: user.id, decided_at: new Date().toISOString() }, { onConflict: "shipment_id" });
  if (error) return { ok: false, message: error.message };
  await audit(db, { actorId: user.id, action: `analytics.link_${status.toLowerCase()}`, entity: "order_links", entityId: shipmentId, meta: { orderId, note } });
  revalidatePath("/analytics/data-check");
  revalidatePath("/analytics");
  return { ok: true, message: status === "CONFIRMED" ? "Linked." : "Left unlinked (Direct / Phone order)." };
}

/** Probable match → confirmed. */
export async function confirmLinkAction(shipmentId: string, orderId: string): Promise<ActionResult> {
  return decide(shipmentId, orderId, "CONFIRMED", "Probable match confirmed");
}

/** Probable match (or any link) → rejected: the shipment counts as a Direct / Phone order. */
export async function rejectLinkAction(shipmentId: string): Promise<ActionResult> {
  return decide(shipmentId, null, "REJECTED", "Rejected");
}

/** Link an unmatched shipment to a Shopify order by its number ("#1614" or "1614"). */
export async function linkToOrderAction(shipmentId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: NO };
  const n = orderNumberFromReference(String(form.get("order") ?? ""));
  if (n === null) return { ok: false, message: "Type the Shopify order number, e.g. #1614." };
  const { data: o } = await supabaseAdmin().from("shopify_orders").select("id, name").eq("order_number", n).maybeSingle();
  if (!o) return { ok: false, message: `No Shopify order #${n} in the app. Rebuild analytics data if it's older.` };
  const r = await decide(shipmentId, o.id, "CONFIRMED", `Linked by hand to ${o.name}`);
  return r.ok ? { ok: true, message: `Linked to ${o.name}.` } : r;
}

/** Undo a manual decision: the next sync matches the shipment by the rules again. */
export async function resetLinkAction(shipmentId: string): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  if (!id.safeParse(shipmentId).success) return { ok: false, message: "Invalid request." };
  const db = supabaseAdmin();
  await db.from("order_links").delete().eq("shipment_id", shipmentId);
  await audit(db, { actorId: user.id, action: "analytics.link_reset", entity: "order_links", entityId: shipmentId });
  await analyticsSync(db, { kind: "AUTO", budgetMs: 15_000, userId: user.id }).catch(() => undefined);
  revalidatePath("/analytics/data-check");
  return { ok: true, message: "Back to automatic matching." };
}

/** Map a phone-order product description to one of your products (remembered for future orders). */
export async function saveProductMappingAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: "Only administrators can map products." };
  const description = String(form.get("description") ?? "").trim();
  const choice = String(form.get("product") ?? "");
  if (!description) return { ok: false, message: "Missing description." };
  const db = supabaseAdmin();
  if (!choice) {
    await db.from("product_mappings").delete().eq("description_key", normalise(description));
    revalidatePath("/analytics/products");
    return { ok: true, message: "Mapping removed." };
  }
  // The choice is "sku|title" from the list of your Shopify products.
  const [sku, ...rest] = choice.split("|");
  const title = rest.join("|").trim();
  if (!title) return { ok: false, message: "Choose a product." };
  const { error } = await db.from("product_mappings").upsert({ description_key: normalise(description).slice(0, 300), description: description.slice(0, 300), sku: sku?.trim() || null, product_title: title.slice(0, 300), created_by: user.id }, { onConflict: "description_key" });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/analytics/products");
  revalidatePath("/analytics");
  return { ok: true, message: `“${description}” → ${title}` };
}

const rangeSchema = z.object({ from: z.iso.date(), to: z.iso.date() });

/**
 * Rebuild analytics data for a date range: re-read the Shopify orders created in it (as ordered,
 * refunds, fulfillment AWBs), then courier shipments found on fulfillments, estimates, PIN lookups and
 * matching. What doesn't fit in one minute continues on the 15-minute sync.
 */
export async function rebuildAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: "Only administrators can rebuild analytics data." };
  const p = rangeSchema.safeParse({ from: form.get("from"), to: form.get("to") });
  if (!p.success) return { ok: false, message: "Choose both dates." };
  const { from, to } = p.data.from <= p.data.to ? p.data : { from: p.data.to, to: p.data.from };
  const db = supabaseAdmin();
  const started = Date.now();
  let shopify: Parameters<typeof analyticsSync>[1]["shopify"];
  if (shopifyEnvStatus().configured) {
    // Without read_all_orders Shopify only returns the last 60 days.
    const oldest = new Date(Date.now() - 59 * 86_400_000).toISOString().slice(0, 10);
    const since = `${from < oldest ? oldest : from}T00:00:00+05:30`;
    const until = `${to}T23:59:59+05:30`;
    await db.from("shopify_orders").update({ shopify_updated_at: "2000-01-01T00:00:00Z" }).gte("ordered_at", since).lte("ordered_at", until);
    const { data: st } = await db.from("shopify_state").select("import_since").maybeSingle();
    const importSince = st?.import_since && st.import_since < since ? st.import_since : since;
    await db.from("shopify_state").update({ sync_cursor: since, import_since: importSince }).eq("id", true);
    const r = await syncShopifyOrders(db, { kind: "SYNC", budgetMs: 25_000 });
    shopify = { fetched: r.seen, created: r.created, updated: r.updated, complete: r.complete, ...(r.ok ? {} : { error: r.message }) };
  }
  const d = await analyticsSync(db, { kind: "REBUILD", budgetMs: Math.max(10_000, 52_000 - (Date.now() - started)), userId: user.id, range: { from, to }, shopify });
  await audit(db, { actorId: user.id, action: "analytics.rebuild", entity: "analytics_sync_log", meta: { from, to } });
  revalidatePath("/analytics", "layout");
  const unfinished = (shopify && !shopify.complete) || (d.discovered?.remaining ?? 0) > 0 || (d.estimated?.remaining ?? 0) > 0;
  return { ok: !d.errors.length && !shopify?.error, message: `${shopify ? `Shopify: ${shopify.fetched} orders read. ` : ""}${d.discovered ? `${d.discovered.added} courier shipments added from Shopify fulfillments. ` : ""}${d.matching ? `Matched ${d.matching.matched}, probable ${d.matching.probable}, unmatched ${d.matching.unmatched}.` : ""}${unfinished ? " The rest continues automatically every 15 minutes." : ""}${d.errors.length ? ` Errors: ${d.errors.join("; ")}` : ""}` };
}
