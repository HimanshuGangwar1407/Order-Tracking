/**
 * Rate-card estimates (pure: unit-tested): the fallback when a courier's rate API fails, and the
 * source of delivery days when the API gives none. The card is the courier's price list, uploaded
 * as CSV: one row per zone and weight slab.
 *
 *   zone,min_kg,max_kg,price,extra_per_kg,days
 *   A,0,0.5,35,,1
 *   D,0.5,5,90,40,5
 *
 * `price` covers up to max_kg; above the highest slab of a zone, extra_per_kg (per started kg)
 * applies. COD and fuel surcharge rules and GST come from the card's settings.
 *
 * Zones (approximation of the usual Indian A–E zones; the quote says which zone was used):
 *   A same city (first 3 PIN digits equal) · B same region (first 2 digits) · C metro to metro
 *   E special: North-East (78, 79), Jammu & Kashmir / Ladakh (18, 19), Andaman (744) · D rest of India
 */
import { money } from "@/server/remittance/report";
import type { RateQuote } from "@/lib/couriers/types";

export interface RateSlab {
  zone: string;
  min_kg: number;
  max_kg: number;
  price: number;
  extra_per_kg?: number | null;
  days?: number | null;
}

export interface RateCard {
  slabs: RateSlab[];
  cod_percent: number;
  cod_min: number;
  fuel_percent: number;
  gst_percent: number;
}

const METRO_PREFIXES = ["11", "400", "700", "600", "560", "500", "380", "411"];
const SPECIAL_PREFIXES = ["78", "79", "18", "19", "744"];

export function zoneFor(originPin: string, destPin: string): "A" | "B" | "C" | "D" | "E" {
  if (SPECIAL_PREFIXES.some((p) => destPin.startsWith(p))) return "E";
  if (originPin.slice(0, 3) === destPin.slice(0, 3)) return "A";
  if (originPin.slice(0, 2) === destPin.slice(0, 2)) return "B";
  const metro = (pin: string) => METRO_PREFIXES.some((p) => pin.startsWith(p));
  if (metro(originPin) && metro(destPin)) return "C";
  return "D";
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** CSV table (header + rows) → slabs, with a message per bad row. */
export function parseRateCard(table: string[][]): { slabs: RateSlab[]; problems: string[] } {
  const [header, ...rows] = table;
  const problems: string[] = [];
  if (!header) return { slabs: [], problems: ["The file is empty."] };
  const key = (h: string) => h.toLowerCase().replace(/[^a-z_]/g, "");
  const col = (name: string) => header.findIndex((h) => key(h) === name);
  const c = { zone: col("zone"), min: col("min_kg"), max: col("max_kg"), price: col("price"), extra: col("extra_per_kg"), days: col("days") };
  if (c.zone < 0 || c.max < 0 || c.price < 0) return { slabs: [], problems: ["Columns needed: zone, min_kg, max_kg, price (optional: extra_per_kg, days)."] };
  const slabs: RateSlab[] = [];
  rows.forEach((row, i) => {
    if (row.every((v) => !v?.trim())) return;
    const zone = (row[c.zone] ?? "").trim().toUpperCase();
    const min = c.min >= 0 ? (money(row[c.min]) ?? 0) : 0;
    const max = money(row[c.max]);
    const price = money(row[c.price]);
    if (!zone || max === null || price === null || max <= min || price < 0) {
      problems.push(`Row ${i + 2}: needs a zone, max_kg above min_kg and a price.`);
      return;
    }
    slabs.push({ zone, min_kg: min, max_kg: max, price, extra_per_kg: c.extra >= 0 ? money(row[c.extra]) : null, days: c.days >= 0 ? money(row[c.days]) : null });
  });
  return { slabs, problems };
}

/** Price for a chargeable weight in a zone, or null when the card has no slab for it. */
export function estimateFromRateCard(card: RateCard, input: { originPin: string; destPin: string; chargeableKg: number; paymentType: "PREPAID" | "COD"; codAmount?: number | null }, courierName: string): RateQuote | null {
  const zone = zoneFor(input.originPin, input.destPin);
  const slabs = card.slabs.filter((s) => s.zone === zone).sort((a, b) => a.max_kg - b.max_kg);
  if (!slabs.length) return null;
  const kg = input.chargeableKg;
  let slab = slabs.find((s) => kg > s.min_kg - 1e-9 && kg <= s.max_kg + 1e-9) ?? null;
  let freight: number;
  if (slab) freight = slab.price;
  else {
    const top = slabs[slabs.length - 1]!;
    if (kg <= top.max_kg || !top.extra_per_kg) return null;
    slab = top;
    freight = top.price + Math.ceil(kg - top.max_kg) * top.extra_per_kg;
  }
  const cod = input.paymentType === "COD" ? r2(Math.max(card.cod_min, ((input.codAmount ?? 0) * card.cod_percent) / 100)) : 0;
  const fuel = r2((freight * card.fuel_percent) / 100);
  const tax = r2(((freight + cod + fuel) * card.gst_percent) / 100);
  return {
    service: `${courierName} (rate card)`,
    amount: r2(freight + cod + fuel + tax),
    currency: "INR",
    estimatedDays: slab.days ?? null,
    maxDays: slab.days ?? null,
    breakdown: { freight: r2(freight), ...(cod ? { cod } : {}), ...(fuel ? { fuel } : {}), tax },
    includesTax: true,
    chargedWeightKg: kg,
    zone,
    notes: [`Estimated from rate card (zone ${zone})`],
  };
}

/** Delivery days from the rate card, for quotes whose API gives none. */
export function daysFromRateCard(card: RateCard | null | undefined, originPin: string, destPin: string, chargeableKg: number): number | null {
  if (!card) return null;
  const zone = zoneFor(originPin, destPin);
  const s = card.slabs.filter((x) => x.zone === zone).sort((a, b) => a.max_kg - b.max_kg);
  return (s.find((x) => chargeableKg <= x.max_kg) ?? s[s.length - 1])?.days ?? null;
}
