import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { createShopifyClient, ShopifyError, type ShopifyClient } from "@/lib/shopify/client";
import { readShopifyConfig } from "@/lib/shopify/config";
import { ORDER_QUERY, ORDERS_QUERY } from "@/lib/shopify/queries";
import { mapShopifyOrder, orderNoCandidates, shopifyOrderNodeSchema, type ShopifyOrderNode } from "./orders";

type Db = SupabaseClient<Database>;

export class ShopifyNotConfigured extends Error {
  constructor() {
    super("Shopify is not connected: set SHOPIFY_STORE_DOMAIN and SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET (see SHOPIFY_SETUP.md).");
    this.name = "ShopifyNotConfigured";
  }
}

export function shopifyClient(): ShopifyClient {
  const config = readShopifyConfig();
  if (!config) throw new ShopifyNotConfigured();
  return createShopifyClient(config);
}

export type LogKind = Database["public"]["Tables"]["shopify_sync_log"]["Insert"]["kind"];

export async function logShopify(db: Db, entry: { kind: LogKind; ok: boolean; message: string; topic?: string | null; orders?: number; details?: Record<string, unknown> }) {
  await db.from("shopify_sync_log").insert({ kind: entry.kind, ok: entry.ok, message: entry.message.slice(0, 1000), topic: entry.topic ?? null, orders: entry.orders ?? 0, details: (entry.details ?? null) as Json });
}

export interface SaveOutcome {
  id: string;
  created: boolean;
  changed: boolean;
}

/**
 * Save one order (idempotent: keyed on the Shopify order id). Unchanged orders (same updatedAt)
 * aren't written again. Line items are replaced with Shopify's current list. An order without a
 * shipment is linked to an imported shipment with the same order number (e.g. booked via Shipway).
 */
export async function saveShopifyOrder(db: Db, node: ShopifyOrderNode, opts: { force?: boolean } = {}): Promise<SaveOutcome> {
  const { order, items, refunds } = mapShopifyOrder(node);
  const { data: existing } = await db.from("shopify_orders").select("id, shopify_updated_at, shipment_id").eq("shopify_id", order.shopify_id).maybeSingle();
  if (existing && !opts.force && Date.parse(existing.shopify_updated_at) === Date.parse(order.shopify_updated_at)) {
    return { id: existing.id, created: false, changed: false };
  }
  const now = new Date().toISOString();
  const { data: saved, error } = await db
    .from("shopify_orders")
    .upsert({ ...order, raw: node as unknown as Json, synced_at: now }, { onConflict: "shopify_id" })
    .select("id, shipment_id")
    .single();
  if (error || !saved) throw new Error(`Saving Shopify order ${order.name}: ${error?.message ?? "unknown error"}`);
  const { error: delError } = await db.from("shopify_order_items").delete().eq("order_id", saved.id);
  if (delError) throw new Error(`Saving items of ${order.name}: ${delError.message}`);
  if (items.length) {
    const { error: itemError } = await db.from("shopify_order_items").insert(items.map((i) => ({ ...i, order_id: saved.id })));
    if (itemError) throw new Error(`Saving items of ${order.name}: ${itemError.message}`);
  }
  // Refunds (analytics: negative on their own date). Re-saved with their line items each time.
  for (const r of refunds) {
    const { data: ref, error: refError } = await db
      .from("shopify_refunds")
      .upsert({ order_id: saved.id, shopify_refund_id: r.shopify_refund_id, refunded_at: r.refunded_at, amount: r.amount, note: r.note }, { onConflict: "shopify_refund_id" })
      .select("id")
      .single();
    if (refError || !ref) throw new Error(`Saving refunds of ${order.name}: ${refError?.message ?? "unknown error"}`);
    await db.from("shopify_refund_items").delete().eq("refund_id", ref.id);
    if (r.items.length) {
      const { error: riError } = await db.from("shopify_refund_items").insert(r.items.map((i) => ({ ...i, refund_id: ref.id })));
      if (riError) throw new Error(`Saving refund items of ${order.name}: ${riError.message}`);
    }
  }
  if (!saved.shipment_id) await linkByOrderNumber(db, [{ id: saved.id, name: order.name }]);
  return { id: saved.id, created: !existing, changed: true };
}

/** Link orders to shipments that carry the same order number ("1614" or "#1614"). Real shipments only. */
export async function linkByOrderNumber(db: Db, orders: { id: string; name: string }[]): Promise<number> {
  if (!orders.length) return 0;
  const byNo = new Map<string, string>();
  for (const o of orders) for (const n of orderNoCandidates(o.name)) byNo.set(n, o.id);
  const { data: ships } = await db.from("shipments").select("id, order_no, created_at").in("order_no", [...byNo.keys()]).eq("is_demo", false).neq("current_status", "CANCELLED").order("created_at", { ascending: false });
  let linked = 0;
  const done = new Set<string>();
  for (const s of ships ?? []) {
    const orderId = byNo.get(s.order_no);
    if (!orderId || done.has(orderId)) continue;
    done.add(orderId);
    const { error } = await db.from("shopify_orders").update({ shipment_id: s.id }).eq("id", orderId).is("shipment_id", null);
    if (!error) linked++;
  }
  return linked;
}

/** Re-try links for recent unlinked orders (their shipment may have been imported later). */
export async function linkUnlinkedOrders(db: Db, days = 90): Promise<number> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data } = await db.from("shopify_orders").select("id, name").is("shipment_id", null).is("cancelled_at", null).gte("ordered_at", since).limit(1000);
  return linkByOrderNumber(db, data ?? []);
}

/** Fetch one order by its numeric id and save it (webhooks, refresh). */
export async function fetchAndSaveOrder(db: Db, client: ShopifyClient, shopifyId: number): Promise<SaveOutcome | null> {
  const data = await client.graphql<{ order: unknown }>(ORDER_QUERY, { id: `gid://shopify/Order/${shopifyId}` });
  if (!data.order) return null;
  const node = shopifyOrderNodeSchema.parse(data.order);
  return saveShopifyOrder(db, node);
}

export interface SyncResult {
  ok: boolean;
  pages: number;
  seen: number;
  created: number;
  updated: number;
  unchanged: number;
  linked: number;
  errors: string[];
  complete: boolean;
  cursor: string | null;
  message: string;
}

const PAGE_SIZE = 50;
/** Orders saved in parallel; the cursor moves after each group. */
const SAVE_GROUP = 5;
const OVERLAP_MS = 60_000;

/** Shopify search syntax for "updated since cursor, created since the first-import date". */
export function syncQuery(cursor: string, since: string | null): string {
  const after = new Date(Date.parse(cursor) - OVERLAP_MS).toISOString();
  return since ? `updated_at:>='${after}' AND created_at:>='${since}'` : `updated_at:>='${after}'`;
}

/**
 * Backup sync: every order created or updated since the cursor, oldest change first, a page at a
 * time; the cursor moves after each page, so a run that runs out of time resumes where it stopped.
 * Does nothing until the first import has been chosen in Settings (it sets the cursor).
 */
export async function syncShopifyOrders(db: Db, opts: { kind: "SYNC" | "CRON" | "IMPORT"; client?: ShopifyClient; budgetMs?: number; now?: () => number } = { kind: "SYNC" }): Promise<SyncResult> {
  const now = opts.now ?? Date.now;
  const started = now();
  const budget = opts.budgetMs ?? 45_000;
  const out: SyncResult = { ok: true, pages: 0, seen: 0, created: 0, updated: 0, unchanged: 0, linked: 0, errors: [], complete: false, cursor: null, message: "" };
  const { data: state } = await db.from("shopify_state").select("sync_cursor, import_since").maybeSingle();
  if (!state?.sync_cursor) {
    out.message = "Choose the first import (7, 30 or 90 days) in Settings → Integrations → Shopify first.";
    out.complete = true;
    return out;
  }
  let client: ShopifyClient;
  try {
    client = opts.client ?? shopifyClient();
  } catch (e) {
    out.ok = false;
    out.message = e instanceof Error ? e.message : String(e);
    return out;
  }
  const query = syncQuery(state.sync_cursor, state.import_since);
  let cursor: string | null = state.sync_cursor;
  let after: string | null = null;
  try {
    for (;;) {
      if (now() - started > budget) break;
      const data: { orders: { nodes: unknown[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await client.graphql(ORDERS_QUERY, { first: PAGE_SIZE, after, query });
      out.pages++;
      // Orders come oldest change first, so after each group everything up to the group's newest
      // change is saved and the cursor can move: a run that runs out of time mid-page loses nothing.
      const nodes = data.orders.nodes;
      let stopped = false;
      for (let i = 0; i < nodes.length; i += SAVE_GROUP) {
        if (i > 0 && now() - started > budget) {
          stopped = true;
          break;
        }
        let groupMax: string | null = null;
        await Promise.all(
          nodes.slice(i, i + SAVE_GROUP).map(async (raw) => {
            out.seen++;
            const parsed = shopifyOrderNodeSchema.safeParse(raw);
            if (!parsed.success) {
              out.errors.push(`Order ${(raw as { name?: string }).name ?? "?"}: unexpected shape (${parsed.error.issues[0]?.path.join(".")})`);
              return;
            }
            try {
              const r = await saveShopifyOrder(db, parsed.data);
              if (r.created) out.created++;
              else if (r.changed) out.updated++;
              else out.unchanged++;
            } catch (e) {
              out.errors.push(e instanceof Error ? e.message : String(e));
            }
            if (!groupMax || parsed.data.updatedAt > groupMax) groupMax = parsed.data.updatedAt;
          }),
        );
        const gm = groupMax as string | null;
        if (gm && (!cursor || gm > cursor)) {
          cursor = gm;
          await db.from("shopify_state").update({ sync_cursor: cursor }).eq("id", true);
        }
      }
      if (stopped) break;
      if (!data.orders.pageInfo.hasNextPage) {
        out.complete = true;
        break;
      }
      after = data.orders.pageInfo.endCursor;
    }
  } catch (e) {
    out.ok = false;
    out.errors.unshift(e instanceof ShopifyError || e instanceof Error ? e.message : String(e));
  }
  out.linked = await linkUnlinkedOrders(db).catch(() => 0);
  out.cursor = cursor;
  out.ok = out.ok && out.errors.length === 0;
  out.message = out.ok
    ? `${out.created} new, ${out.updated} updated, ${out.unchanged} unchanged${out.linked ? `, ${out.linked} linked to shipments` : ""}${out.complete ? "" : " (continues on the next run)"}`
    : out.errors[0]!;
  const finished = new Date(now()).toISOString();
  await db
    .from("shopify_state")
    .update({ last_sync_at: finished, last_sync_ok: out.ok, last_error: out.ok ? null : out.errors[0]!.slice(0, 500) })
    .eq("id", true);
  // The first import is done once a run reaches the end (the button, or later cron runs).
  if (out.ok && out.complete) await db.from("shopify_state").update({ initial_import_done_at: finished }).eq("id", true).is("initial_import_done_at", null);
  await logShopify(db, { kind: opts.kind, ok: out.ok, message: out.message, orders: out.created + out.updated, details: { pages: out.pages, seen: out.seen, created: out.created, updated: out.updated, unchanged: out.unchanged, linked: out.linked, complete: out.complete, errors: out.errors.slice(0, 10) } });
  return out;
}

/** First import: orders created in the last N days. Sets the cursor, then syncs (continues on cron). */
export async function startInitialImport(db: Db, days: 7 | 30 | 90, opts: { client?: ShopifyClient; budgetMs?: number; now?: () => number } = {}): Promise<SyncResult> {
  const since = new Date((opts.now ?? Date.now)() - days * 86_400_000).toISOString();
  await db.from("shopify_state").update({ sync_cursor: since, import_since: since, initial_import_days: days, initial_import_done_at: null }).eq("id", true);
  return syncShopifyOrders(db, { kind: "IMPORT", ...opts });
}
