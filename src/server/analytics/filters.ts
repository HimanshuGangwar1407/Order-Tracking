import type { AnalyticsFilters } from "./load";
import { grainFor, type Bucket, type Grain } from "./delivery";

const DAY = 86_400_000;
const ist = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ms));
const okDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export const PRESETS = [
  ["today", "Today"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["this_month", "This month"],
  ["last_month", "Last month"],
  ["custom", "Custom dates"],
] as const;
export type Preset = (typeof PRESETS)[number][0];

/** Date presets (India time); default: the last 30 days. Pure: unit-tested. */
export function rangeFor(preset: string, from: unknown, to: unknown, now = Date.now()): { from: string; to: string; preset: Preset } {
  const today = ist(now);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const pad = (n: number) => String(n).padStart(2, "0");
  switch (preset) {
    case "today":
      return { from: today, to: today, preset };
    case "7d":
      return { from: ist(now - 6 * DAY), to: today, preset };
    case "this_month":
      return { from: `${today.slice(0, 7)}-01`, to: today, preset };
    case "last_month": {
      const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
      const end = ist(Date.parse(`${today.slice(0, 7)}-01T12:00:00+05:30`) - DAY);
      return { from: `${py}-${pad(pm)}-01`, to: end, preset };
    }
    case "custom":
      if (okDate(from) && okDate(to)) return from <= to ? { from, to, preset } : { from: to, to: from, preset };
      break;
  }
  return { from: ist(now - 29 * DAY), to: today, preset: "30d" };
}

export const STATUS_OPTIONS: [Bucket, string][] = [
  ["DELIVERED", "Delivered"],
  ["RTO", "RTO"],
  ["RETURNED", "Returned (reverse pickup)"],
  ["IN_TRANSIT", "In transit"],
  ["LOST", "Lost / damaged"],
];

/** URL search params → period, filters, chart grain, order status, and the params to keep on links. */
export function parseAnalyticsParams(sp: Record<string, string | string[] | undefined>, now = Date.now()) {
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).slice(0, 120) : "");
  const range = rangeFor(str("preset") || (okDate(sp.from) ? "custom" : "30d"), sp.from, sp.to, now);
  const filters: AnalyticsFilters = {
    from: range.from,
    to: range.to,
    courierId: /^[0-9a-f-]{36}$/i.test(str("courier")) ? str("courier") : null,
    state: str("state") || null,
    payment: str("payment") === "COD" || str("payment") === "PREPAID" ? (str("payment") as "COD" | "PREPAID") : null,
    demo: str("demo") === "1",
  };
  const status = STATUS_OPTIONS.some(([k]) => k === str("status")) ? (str("status") as Bucket) : null;
  const days = Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / DAY) + 1;
  const grain: Grain = str("grain") === "day" || str("grain") === "week" || str("grain") === "month" ? (str("grain") as Grain) : grainFor(days);
  const keep = Object.fromEntries(
    Object.entries({ preset: range.preset, from: range.from, to: range.to, courier: filters.courierId, state: filters.state, payment: filters.payment, status, grain: str("grain") ? grain : null, demo: filters.demo ? "1" : null }).filter(([, v]) => v),
  ) as Record<string, string>;
  return { range, filters, status, grain, keep, str };
}
