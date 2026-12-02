import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { getCourierEnvStatus } from "@/lib/couriers/env";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import type { RateQuote } from "@/lib/couriers/types";
import { estimateFromRateCard, type RateCard } from "@/server/shipping/rate-card";
import { chargeableKg } from "@/server/shipping/weight";

type Db = SupabaseClient<Database>;
type Kind = Database["public"]["Enums"]["charge_kind"];

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\bshipway\b/g, "")
    .replace(/[^a-z0-9.]+/g, " ")
    .trim();

/**
 * Which quote is this shipment's (pure: unit-tested). For an aggregator (Shipway) the carrier the
 * parcel actually went with ("Shipway Ekart Surface (2 kg)") is matched to the quote of the same
 * name; failing that, the cheapest quote of the same carrier family (first word, e.g. "ekart").
 * For a direct courier: its cheapest quote.
 */
export function pickQuote(quotes: RateQuote[], carrierName: string | null, aggregator: boolean): RateQuote | null {
  if (!quotes.length) return null;
  const cheapest = (qs: RateQuote[]) => [...qs].sort((a, b) => a.amount - b.amount)[0] ?? null;
  if (!aggregator) return cheapest(quotes);
  if (!carrierName) return null;
  const want = norm(carrierName);
  const exact = quotes.find((q) => norm(q.service) === want);
  if (exact) return exact;
  const family = want.split(" ")[0];
  return family ? cheapest(quotes.filter((q) => norm(q.service).split(" ")[0] === family)) : null;
}

/** Estimated charge lines from a quote (+ RTO for returned parcels). Pure. */
export function estimateLines(shipmentId: string, q: RateQuote, opts: { rto: boolean; source: "rate_api" | "rate_card" }): { shipment_id: string; kind: Kind; basis: "ESTIMATED"; amount: number; source: string; reference: string }[] {
  const b = q.breakdown ?? {};
  const parts: [Kind, number | undefined][] = [
    ["FREIGHT", b.freight],
    ["COD", b.cod],
    ["FUEL", b.fuel],
    ["GST", b.tax],
    ["OTHER", b.other],
  ];
  const lines = parts.filter(([, v]) => typeof v === "number" && v > 0).map(([kind, v]) => ({ kind, amount: Math.round(v! * 100) / 100 }));
  if (!lines.length) lines.push({ kind: "FREIGHT", amount: q.amount });
  if (opts.rto && q.rtoAmount) lines.push({ kind: "RTO", amount: q.rtoAmount });
  return lines.map((l) => ({ shipment_id: shipmentId, kind: l.kind, basis: "ESTIMATED" as const, amount: l.amount, source: opts.source, reference: `${q.service} (today's rates)` }));
}

export interface EstimateResult {
  checked: number;
  estimated: number;
  skipped: number;
  remaining: number;
  notes: string[];
}

/**
 * Estimate shipping charges for real shipments that have none yet (no actual, quoted or estimated
 * line), from the paying courier's rate API at today's rates (read-only), else its rate card.
 * Idempotent and resumable: runs in small batches against a time budget.
 */
export async function estimateMissingCosts(system: Db, opts: { budgetMs?: number; limit?: number } = {}): Promise<EstimateResult> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 40_000;
  const out: EstimateResult = { checked: 0, estimated: 0, skipped: 0, remaining: 0, notes: [] };

  const [{ data: couriers }, { data: cards }, { data: defaultPickup }, { data: priced }] = await Promise.all([
    system.from("couriers").select("id, name, adapter_key, settings, is_enabled"),
    system.from("rate_cards").select("courier_id, slabs, cod_percent, cod_min, fuel_percent, gst_percent"),
    system.from("pickup_addresses").select("postal_code").eq("is_default", true).maybeSingle(),
    system.from("shipment_charges").select("shipment_id").limit(100_000),
  ]);
  const has = new Set((priced ?? []).map((p) => p.shipment_id));
  const courierBy = new Map((couriers ?? []).map((c) => [c.id, c]));
  const cardBy = new Map((cards ?? []).map((c) => [c.courier_id, { slabs: c.slabs as unknown as RateCard["slabs"], cod_percent: Number(c.cod_percent), cod_min: Number(c.cod_min), fuel_percent: Number(c.fuel_percent), gst_percent: Number(c.gst_percent) } satisfies RateCard]));

  const candidates: { id: string; courier_id: string | null; aggregator_courier_id: string | null; carrier_name: string | null; ship_to_postal_code: string | null; origin_postal_code: string | null; raw_import: Json | null; weight_kg: number | null; length_cm: number | null; width_cm: number | null; height_cm: number | null; payment_type: string; cod_amount: number | null; declared_value: number | null; current_status: string }[] = [];
  for (let from = 0; from < 100_000; from += 1000) {
    const { data } = await system
      .from("shipments")
      .select("id, courier_id, aggregator_courier_id, carrier_name, ship_to_postal_code, origin_postal_code, raw_import, weight_kg, length_cm, width_cm, height_cm, payment_type, cod_amount, declared_value, current_status")
      .eq("is_demo", false)
      .neq("current_status", "CANCELLED")
      .order("id")
      .range(from, from + 999);
    candidates.push(...((data ?? []) as typeof candidates).filter((s) => !has.has(s.id)));
    if (!data || data.length < 1000) break;
  }
  const todo = candidates.slice(0, opts.limit ?? 10_000);
  const cache = new Map<string, Promise<RateQuote[]>>();

  for (const s of todo) {
    if (Date.now() - started > budget) break;
    out.checked++;
    const payerId = s.aggregator_courier_id ?? s.courier_id;
    const payer = payerId ? courierBy.get(payerId) : null;
    const raw = (s.raw_import ?? {}) as { pickup_address?: { pincode?: string | number } };
    const origin = s.origin_postal_code ?? (raw.pickup_address?.pincode ? String(raw.pickup_address.pincode) : null) ?? defaultPickup?.postal_code ?? null;
    const dest = s.ship_to_postal_code;
    if (!payer || !origin || !dest || !/^\d{6}$/.test(origin) || !/^\d{6}$/.test(dest)) {
      out.skipped++;
      continue;
    }
    const weight = Math.max(0.1, Number(s.weight_kg ?? 0.5));
    const cod = s.payment_type === "COD";
    const rto = s.current_status === "RTO_INITIATED" || s.current_status === "RTO_DELIVERED";
    let quote: RateQuote | null = null;
    let source: "rate_api" | "rate_card" = "rate_api";
    const def = findCourierDefinition(payer.adapter_key);
    if (def && payer.is_enabled && getCourierEnvStatus(def).configured) {
      const key = `${payer.id}|${origin}|${dest}|${weight}|${cod ? Math.round(Number(s.cod_amount ?? 0) / 100) : "p"}`;
      if (!cache.has(key)) {
        const adapter = createConfiguredAdapter(payer.adapter_key, (payer.settings ?? {}) as Record<string, unknown>);
        cache.set(
          key,
          adapter.getRates
            ? adapter
                .getRates({ originPostalCode: origin, originCountry: "IN", destination: { postalCode: dest, country: "IN" }, parcel: { weightKg: weight, lengthCm: s.length_cm, widthCm: s.width_cm, heightCm: s.height_cm }, paymentType: cod ? "COD" : "PREPAID", codAmount: s.cod_amount, declaredValue: Number(s.declared_value ?? 0) })
                .catch(() => [])
            : Promise.resolve([]),
        );
      }
      quote = pickQuote(await cache.get(key)!, s.carrier_name, Boolean(s.aggregator_courier_id) || payer.adapter_key === "shipway");
    }
    const card = cardBy.get(payer.id);
    if (!quote && card) {
      quote = estimateFromRateCard(card, { originPin: origin, destPin: dest, chargeableKg: chargeableKg({ deadKg: weight, lengthCm: s.length_cm, widthCm: s.width_cm, heightCm: s.height_cm }), paymentType: cod ? "COD" : "PREPAID", codAmount: s.cod_amount }, payer.name);
      source = "rate_card";
    }
    if (!quote) {
      out.skipped++;
      if (out.notes.length < 10) out.notes.push(`${s.carrier_name ?? payer.name} to ${dest}: no matching quote`);
      continue;
    }
    const { error } = await system.from("shipment_charges").upsert(estimateLines(s.id, quote, { rto, source }), { onConflict: "shipment_id,kind,basis,source" });
    if (error) out.notes.push(error.message);
    else out.estimated++;
  }
  out.remaining = Math.max(0, candidates.length - out.estimated - out.skipped);
  return out;
}
