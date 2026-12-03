import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { getCourierEnvStatus } from "@/lib/couriers/env";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import type { RateQuote, ServiceabilityResult } from "@/lib/couriers/types";
import { addBadges, addDaysIst, serviceMode, type CourierOutcome, type QuoteRow } from "./rank";
import { daysFromRateCard, estimateFromRateCard, type RateCard } from "./rate-card";
import { chargeableKg } from "./weight";

type Db = SupabaseClient<Database>;

export interface QuoteInput {
  originPin: string;
  destPin: string;
  deadKg: number;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  boxes?: number;
  paymentType: "PREPAID" | "COD";
  codAmount?: number | null;
  declaredValue: number;
}

export interface QuoteResult {
  rows: QuoteRow[];
  couriers: CourierOutcome[];
  chargeableKg: number;
}

const TIMEOUT_MS = 20_000;

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000}s`)), ms))]);
}

/**
 * Live quotes from every enabled, configured courier, in parallel. A courier that doesn't serve
 * the PIN, fails or times out never blocks the others: it gets an outcome message, and its rate
 * card (if uploaded) stands in, labelled as an estimate. Read-only at the couriers.
 */
export async function getQuotes(db: Db, input: QuoteInput): Promise<QuoteResult> {
  const kg = chargeableKg({ deadKg: input.deadKg, lengthCm: input.lengthCm, widthCm: input.widthCm, heightCm: input.heightCm, boxes: input.boxes });
  const [{ data: couriers }, { data: cards }] = await Promise.all([
    db.from("couriers").select("id, name, adapter_key, settings, is_enabled").eq("is_enabled", true).neq("adapter_key", "mock").order("name"),
    db.from("rate_cards").select("courier_id, slabs, cod_percent, cod_min, fuel_percent, gst_percent"),
  ]);
  const cardBy = new Map((cards ?? []).map((c) => [c.courier_id, { slabs: c.slabs as unknown as RateCard["slabs"], cod_percent: Number(c.cod_percent), cod_min: Number(c.cod_min), fuel_percent: Number(c.fuel_percent), gst_percent: Number(c.gst_percent) } satisfies RateCard]));

  const results = await Promise.all(
    (couriers ?? []).map(async (c): Promise<{ rows: Omit<QuoteRow, "badges">[]; outcome: CourierOutcome }> => {
      const started = Date.now();
      const def = findCourierDefinition(c.adapter_key);
      const card = cardBy.get(c.id) ?? null;
      const fromCard = (why: string): { rows: Omit<QuoteRow, "badges">[]; outcome: CourierOutcome } => {
        const est = card ? estimateFromRateCard(card, { originPin: input.originPin, destPin: input.destPin, chargeableKg: kg, paymentType: input.paymentType, codAmount: input.codAmount }, c.name) : null;
        return {
          rows: est ? [toRow(c, est, "rate_card", null, null, input.paymentType === "COD" ? true : null)] : [],
          outcome: { courierId: c.id, courierName: c.name, status: est ? "ok" : "failed", message: est ? `${why}; estimated from the rate card` : why, ms: Date.now() - started },
        };
      };
      if (!def || !getCourierEnvStatus(def).configured) {
        return { rows: [], outcome: { courierId: c.id, courierName: c.name, status: "not_configured", message: `${c.name} is not configured (credentials missing)` } };
      }
      try {
        const adapter = createConfiguredAdapter(c.adapter_key, (c.settings ?? {}) as Record<string, unknown>);
        let serviceability: ServiceabilityResult | null = null;
        if (adapter.checkServiceability) {
          serviceability = await withTimeout(adapter.checkServiceability(input.destPin, input.paymentType), TIMEOUT_MS, `${c.name} PIN check`);
          if (!serviceability.serviceable) {
            return { rows: [], outcome: { courierId: c.id, courierName: c.name, status: "not_serviceable", message: `${c.name}: ${serviceability.message ?? "doesn't deliver to this PIN"}`, ms: Date.now() - started } };
          }
          if (input.paymentType === "COD" && serviceability.maxCodAmount && (input.codAmount ?? 0) > serviceability.maxCodAmount) {
            return { rows: [], outcome: { courierId: c.id, courierName: c.name, status: "not_serviceable", message: `${c.name}: COD above its limit of ₹${serviceability.maxCodAmount.toLocaleString("en-IN")}`, ms: Date.now() - started } };
          }
        }
        if (!adapter.getRates || !adapter.capabilities.rates) return fromCard(`${c.name}: rate not available via API`);
        const quotes = await withTimeout(
          adapter.getRates({
            originPostalCode: input.originPin,
            originCountry: "IN",
            destination: { postalCode: input.destPin, country: "IN" },
            // The rate APIs take one package: several boxes are quoted at their total chargeable weight.
            parcel: { weightKg: Math.max(0.01, (input.boxes ?? 1) > 1 ? kg : input.deadKg), lengthCm: input.lengthCm, widthCm: input.widthCm, heightCm: input.heightCm },
            paymentType: input.paymentType,
            declaredValue: input.declaredValue,
            codAmount: input.codAmount,
          }),
          TIMEOUT_MS,
          `${c.name} rates`,
        );
        if (!quotes.length) return fromCard(`${c.name} returned no rates for this route`);
        const cardDays = daysFromRateCard(card, input.originPin, input.destPin, kg);
        return {
          rows: quotes.map((q) => toRow(c, q, "live", serviceability?.pickup ?? null, cardDays, input.paymentType === "COD" ? true : (serviceability?.cod ?? null))),
          outcome: { courierId: c.id, courierName: c.name, status: "ok", message: `${quotes.length} option${quotes.length === 1 ? "" : "s"}`, ms: Date.now() - started },
        };
      } catch (e) {
        return fromCard(`${c.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
  );
  return { rows: addBadges(results.flatMap((r) => r.rows)), couriers: results.map((r) => r.outcome), chargeableKg: kg };
}

function toRow(c: { id: string; name: string; adapter_key: string }, q: RateQuote, source: "live" | "rate_card", pickup: boolean | null, cardDays: number | null = null, codAvailable: boolean | null = null): Omit<QuoteRow, "badges"> {
  const maxDays = q.maxDays ?? q.estimatedDays ?? cardDays ?? null;
  const notes = [...(q.notes ?? [])];
  if (maxDays !== null && q.maxDays == null && q.estimatedDays == null && cardDays !== null) notes.push("Delivery days from your rate card");
  return {
    key: `${c.id}|${q.service}|${JSON.stringify(q.bookingOptions ?? {})}`,
    courierId: c.id,
    courierName: c.name,
    adapterKey: c.adapter_key,
    service: q.service,
    amount: q.amount,
    currency: q.currency,
    breakdown: q.breakdown ?? {},
    includesTax: q.includesTax ?? null,
    minDays: q.minDays ?? null,
    maxDays,
    eddDate: addDaysIst(maxDays),
    source,
    pickupAvailable: pickup,
    chargedWeightKg: q.chargedWeightKg ?? null,
    zone: q.zone ?? null,
    bookingOptions: q.bookingOptions ?? {},
    notes,
    mode: serviceMode(q.service, q.bookingOptions ?? {}),
    codAvailable,
  };
}

/** City and state for a PIN (receiver auto-fill): Ekart gives full names, Delhivery district + state code. */
export async function lookupPin(db: Db, pin: string): Promise<{ city: string | null; state: string | null; source: string | null }> {
  const { data: couriers } = await db.from("couriers").select("adapter_key, settings").eq("is_enabled", true).in("adapter_key", ["ekart", "delhivery"]);
  for (const key of ["ekart", "delhivery"]) {
    const c = couriers?.find((x) => x.adapter_key === key);
    const def = findCourierDefinition(key);
    if (!c || !def || !getCourierEnvStatus(def).configured) continue;
    try {
      const a = createConfiguredAdapter(key, (c.settings ?? {}) as Record<string, unknown>);
      const r = await withTimeout(a.checkServiceability!(pin), 8_000, "PIN lookup");
      if (r.city || r.state) return { city: r.city ?? null, state: r.state ?? null, source: def.displayName };
    } catch {
      /* try the next courier */
    }
  }
  return { city: null, state: null, source: null };
}
