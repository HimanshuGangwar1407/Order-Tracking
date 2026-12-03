/**
 * Quote comparison (pure: unit-tested): one row per bookable option, Cheapest and Fastest
 * badges, sorting by price or speed.
 */
import type { RateBreakdown } from "@/lib/couriers/types";

export interface QuoteRow {
  /** Stable id for this option: courier + service (+ carrier for aggregators). */
  key: string;
  courierId: string;
  courierName: string;
  adapterKey: string;
  service: string;
  amount: number;
  currency: string;
  breakdown: RateBreakdown;
  includesTax: boolean | null;
  minDays: number | null;
  maxDays: number | null;
  /** yyyy-mm-dd (IST): today + maxDays. */
  eddDate: string | null;
  source: "live" | "rate_card";
  pickupAvailable: boolean | null;
  chargedWeightKg: number | null;
  zone: string | null;
  bookingOptions: Record<string, unknown>;
  notes: string[];
  badges: ("cheapest" | "fastest")[];
  /** Surface / Express / Air, from the service name (null when the name doesn't say). */
  mode?: ServiceMode | null;
  /** The courier takes COD on this route: true when quoted for COD or its PIN check says so. */
  codAvailable?: boolean | null;
}

export type ServiceMode = "Surface" | "Express" | "Air";

/** Mode from the service name or booking option ("Delhivery Surface (2kg)", "EXPRESS", "Air"). */
export function serviceMode(service: string, bookingOptions: Record<string, unknown> = {}): ServiceMode | null {
  const s = `${service} ${typeof bookingOptions.service === "string" ? bookingOptions.service : ""}`;
  if (/\bair\b/i.test(s)) return "Air";
  if (/express|priority|same\s*day|next\s*day|\bsdd\b|\bndd\b/i.test(s)) return "Express";
  if (/surface|standard|ground|economy/i.test(s)) return "Surface";
  return null;
}

/** Courier-level outcome of a rate request (shown when a courier has no row). */
export interface CourierOutcome {
  courierId: string;
  courierName: string;
  status: "ok" | "not_serviceable" | "failed" | "not_configured" | "no_rates";
  message: string;
  ms?: number;
}

/** Cheapest: lowest price. Fastest: fewest max days (ties: lower price). Badges can coincide. */
export function addBadges(rows: Omit<QuoteRow, "badges">[] | QuoteRow[]): QuoteRow[] {
  const out = rows.map((r) => ({ ...r, badges: [] as QuoteRow["badges"] }));
  if (!out.length) return out;
  const cheapest = Math.min(...out.map((r) => r.amount));
  for (const r of out) if (r.amount === cheapest) r.badges.push("cheapest");
  const timed = out.filter((r) => r.maxDays !== null);
  if (timed.length) {
    const fastestDays = Math.min(...timed.map((r) => r.maxDays!));
    const best = timed.filter((r) => r.maxDays === fastestDays);
    const bestPrice = Math.min(...best.map((r) => r.amount));
    for (const r of best) if (r.amount === bestPrice) r.badges.push("fastest");
  }
  return out;
}

export function sortQuotes(rows: QuoteRow[], by: "price" | "speed"): QuoteRow[] {
  const days = (r: QuoteRow) => r.maxDays ?? Number.POSITIVE_INFINITY;
  return [...rows].sort((a, b) => (by === "price" ? a.amount - b.amount || days(a) - days(b) : days(a) - days(b) || a.amount - b.amount) || a.service.localeCompare(b.service));
}

/** Pick an option by rule (bulk booking). "preferred" = cheapest from that courier, else cheapest overall. */
export function chooseQuote(rows: QuoteRow[], rule: "cheapest" | "fastest" | "preferred", preferredCourierId?: string | null): QuoteRow | null {
  if (!rows.length) return null;
  if (rule === "fastest") return sortQuotes(rows, "speed")[0] ?? null;
  if (rule === "preferred" && preferredCourierId) {
    const mine = rows.filter((r) => r.courierId === preferredCourierId);
    if (mine.length) return sortQuotes(mine, "price")[0]!;
  }
  return sortQuotes(rows, "price")[0] ?? null;
}

/** today (IST) + n days → yyyy-mm-dd. */
export function addDaysIst(n: number | null, now = Date.now()): string | null {
  if (n === null || n === undefined) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(now));
  return new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
