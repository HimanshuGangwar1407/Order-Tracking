import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { getCourierEnvStatus } from "@/lib/couriers/env";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import { estimateMissingCosts } from "./estimate";
import { discoverFulfillmentShipments, runMatching } from "./jobs";
import { validPin } from "./address";
import { refreshAnalytics } from "./load";

type Db = SupabaseClient<Database>;

/**
 * City / state for the PIN codes of phone orders, from Ekart's PIN lookup (Serviceability V2, the
 * same read-only call Send a Parcel uses), cached in pincode_directory. Small batches.
 */
export async function fillPincodeDirectory(db: Db, opts: { budgetMs?: number } = {}): Promise<number> {
  const started = Date.now();
  const { data: ekart } = await db.from("couriers").select("adapter_key, settings, is_enabled").eq("adapter_key", "ekart").maybeSingle();
  const def = findCourierDefinition("ekart");
  if (!ekart?.is_enabled || !def || !getCourierEnvStatus(def).configured) return 0;
  const adapter = createConfiguredAdapter("ekart", (ekart.settings ?? {}) as Record<string, unknown>);
  if (!adapter.checkServiceability) return 0;
  // Phone orders = shipments without a Shopify link.
  const { data: linked } = await db.from("order_links").select("shipment_id").neq("status", "REJECTED");
  const skip = new Set((linked ?? []).map((l) => l.shipment_id));
  const { data: ships } = await db.from("shipments").select("id, ship_to_postal_code").eq("is_demo", false).not("ship_to_postal_code", "is", null).limit(5000);
  const pins = [...new Set((ships ?? []).filter((s) => !skip.has(s.id)).map((s) => validPin(s.ship_to_postal_code)).filter((p): p is string => Boolean(p)))];
  if (!pins.length) return 0;
  const { data: known } = await db.from("pincode_directory").select("pincode").in("pincode", pins);
  const have = new Set((known ?? []).map((k) => k.pincode));
  let added = 0;
  for (const pin of pins.filter((p) => !have.has(p))) {
    if (Date.now() - started > (opts.budgetMs ?? 5_000)) break;
    try {
      const r = await adapter.checkServiceability(pin);
      await db.from("pincode_directory").upsert({ pincode: pin, city: r.city ?? null, state: r.state ?? null, source: "ekart" });
      added++;
    } catch {
      // Unknown PIN or a courier hiccup: tried again next time.
    }
  }
  return added;
}

export interface SyncDetails {
  shopify?: { fetched: number; created: number; updated: number; complete: boolean; error?: string };
  discovered?: { checked: number; added: number; notConnected: number; notFound: number; remaining: number };
  /** AWBs the courier didn't know: not asked again for 24 hours. */
  notFoundAwbs?: string[];
  estimated?: { estimated: number; remaining: number };
  pincodes?: number;
  matching?: { shipments: number; matched: number; probable: number; unmatched: number; manual: number; duplicates: number };
  errors: string[];
  ms: number;
}

/**
 * The analytics part of a sync (cron every 15 minutes, and the Rebuild button): shipments found on
 * Shopify fulfillments, estimated charges for shipments that have none, PIN lookups, matching, and a
 * log line with the counts. Every step is idempotent and works against the time budget.
 */
export async function analyticsSync(db: Db, opts: { kind: "AUTO" | "REBUILD"; budgetMs: number; userId?: string | null; range?: { from: string; to: string }; shopify?: SyncDetails["shopify"] }): Promise<SyncDetails> {
  const started = Date.now();
  const left = () => opts.budgetMs - (Date.now() - started);
  const d: SyncDetails = { shopify: opts.shopify, errors: [], ms: 0 };
  const step = async <T>(name: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (e) {
      d.errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    }
  };
  // AWBs a courier said it doesn't know (last 24 hours) aren't asked again every 15 minutes.
  const { data: recent } = await db.from("analytics_sync_log").select("details").gte("created_at", new Date(Date.now() - 86_400_000).toISOString()).limit(200);
  const skip = new Set((recent ?? []).flatMap((r) => ((r.details as { notFoundAwbs?: string[] } | null)?.notFoundAwbs ?? [])));
  const disc = await step("Shopify fulfillments", () => discoverFulfillmentShipments(db, { budgetMs: Math.max(3_000, left() * 0.4), skip }));
  if (disc) {
    d.discovered = { checked: disc.checked, added: disc.added, notConnected: disc.notConnected, notFound: disc.notFound.length, remaining: disc.remaining };
    d.notFoundAwbs = disc.notFound.filter((x) => !x.includes(":")).slice(0, 500);
  }
  if (left() > 8_000) {
    const est = await step("Estimated charges", () => estimateMissingCosts(db, { budgetMs: Math.min(15_000, left() * 0.4) }));
    if (est) d.estimated = { estimated: est.estimated, remaining: est.remaining };
  }
  if (left() > 4_000) d.pincodes = await step("PIN lookup", () => fillPincodeDirectory(db, { budgetMs: Math.min(5_000, left() * 0.3) }));
  d.matching = await step("Matching", () => runMatching(db));
  await step("Refresh", () => refreshAnalytics(db));
  d.ms = Date.now() - started;
  const m = d.matching;
  const message = [
    opts.shopify ? `Shopify: ${opts.shopify.fetched} orders read (${opts.shopify.created} new, ${opts.shopify.updated} updated)${opts.shopify.complete ? "" : ", continues"}` : null,
    d.discovered ? `Courier shipments from Shopify fulfillments: ${d.discovered.added} added${d.discovered.remaining ? `, ${d.discovered.remaining} left` : ""}` : null,
    d.estimated?.estimated ? `${d.estimated.estimated} shipments estimated` : null,
    m ? `Matched ${m.matched}, probable ${m.probable}, unmatched ${m.unmatched}, duplicates ${m.duplicates}` : null,
    d.errors.length ? `${d.errors.length} error(s)` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  await db.from("analytics_sync_log").insert({ kind: opts.kind, range_from: opts.range?.from ?? null, range_to: opts.range?.to ?? null, ok: d.errors.length === 0 && !opts.shopify?.error, message: message || "Nothing to do", details: d as unknown as NonNullable<Json>, created_by: opts.userId ?? null });
  return d;
}
