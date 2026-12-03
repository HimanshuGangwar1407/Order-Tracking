import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { getQuotes, type QuoteInput, type QuoteResult } from "./quotes";
import { chargeableKg } from "./weight";

type Db = SupabaseClient<Database>;

export const QUOTE_CACHE_MS = 10 * 60_000;

/**
 * Cache key (pure: unit-tested): route (pickup PIN → delivery PIN), chargeable weight, boxes,
 * payment type and, for COD, the amount (couriers' COD charges depend on it).
 */
export function quoteCacheKey(input: QuoteInput): string {
  const kg = chargeableKg({ deadKg: input.deadKg, lengthCm: input.lengthCm, widthCm: input.widthCm, heightCm: input.heightCm, boxes: input.boxes });
  const cod = input.paymentType === "COD" ? Math.round(input.codAmount ?? 0) : 0;
  return ["v1", input.originPin, input.destPin, kg.toFixed(2), input.boxes ?? 1, input.paymentType, cod].join("|");
}

export interface CachedQuoteResult extends QuoteResult {
  /** When the couriers were asked (ISO); older than now when served from the cache. */
  fetchedAt: string;
  cached: boolean;
}

/** Quotes, reusing ones fetched in the last 10 minutes for the same key (force: ask again). */
export async function getQuotesCached(system: Db, input: QuoteInput, opts: { force?: boolean; now?: number } = {}): Promise<CachedQuoteResult> {
  const now = opts.now ?? Date.now();
  const key = quoteCacheKey(input);
  if (!opts.force) {
    const { data } = await system.from("rate_quote_cache").select("result, created_at").eq("key", key).gt("expires_at", new Date(now).toISOString()).maybeSingle();
    if (data) return { ...(data.result as unknown as QuoteResult), fetchedAt: data.created_at, cached: true };
  }
  const result = await getQuotes(system, input);
  const fetchedAt = new Date(now).toISOString();
  // Only cache answers where no courier failed: a failure (timeout, outage) is worth asking again.
  if (!result.couriers.some((c) => c.status === "failed")) {
    await system.from("rate_quote_cache").upsert({ key, result: result as unknown as NonNullable<Json>, created_at: fetchedAt, expires_at: new Date(now + QUOTE_CACHE_MS).toISOString() }, { onConflict: "key" });
  }
  await system.from("rate_quote_cache").delete().lt("expires_at", new Date(now - QUOTE_CACHE_MS).toISOString());
  return { ...result, fetchedAt, cached: false };
}
