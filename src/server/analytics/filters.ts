import type { AnalyticsFilters } from "./load";
import { financialYear, type GstMode } from "./metrics";

const DAY = 86_400_000;
const ist = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ms));
const okDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export type Preset = "this_month" | "last_month" | "quarter" | "fy" | "last_fy" | "custom";

/** Date presets (India time). Default: this financial year (April–March). Pure: unit-tested. */
export function rangeFor(preset: string, from: unknown, to: unknown, now = Date.now()): { from: string; to: string; preset: Preset } {
  const today = ist(now);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthEnd = (yy: number, mm: number) => ist(Date.parse(`${mm === 12 ? yy + 1 : yy}-${pad(mm === 12 ? 1 : mm + 1)}-01T12:00:00+05:30`) - DAY);
  switch (preset) {
    case "this_month":
      return { from: `${today.slice(0, 7)}-01`, to: today, preset };
    case "last_month": {
      const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
      return { from: `${py}-${pad(pm)}-01`, to: monthEnd(py, pm), preset };
    }
    case "quarter": {
      const q = Math.floor((m - 1) / 3) * 3 + 1;
      return { from: `${y}-${pad(q)}-01`, to: today, preset };
    }
    case "last_fy": {
      const fy = financialYear(today);
      const prev = financialYear(`${Number(fy.from.slice(0, 4)) - 1}-06-01`);
      return { from: prev.from, to: prev.to, preset };
    }
    case "custom":
      if (okDate(from) && okDate(to)) return from <= to ? { from, to, preset } : { from: to, to: from, preset };
      break;
  }
  const fy = financialYear(today);
  return { from: fy.from, to: today < fy.to ? today : fy.to, preset: "fy" };
}

/** URL search params → period, GST mode, filters, and the params to keep on links. */
export function parseAnalyticsParams(sp: Record<string, string | string[] | undefined>, now = Date.now()) {
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).slice(0, 120) : "");
  const range = rangeFor(str("preset") || (okDate(sp.from) ? "custom" : "fy"), sp.from, sp.to, now);
  const mode: GstMode = str("gst") === "excl" ? "excl" : "incl";
  const filters: AnalyticsFilters = {
    from: range.from,
    to: range.to,
    courierId: /^[0-9a-f-]{36}$/i.test(str("courier")) ? str("courier") : null,
    carrier: str("carrier").replace(/[^A-Za-z0-9 ]/g, "").trim().slice(0, 40) || null,
    category: str("category") || null,
    sku: str("sku") || null,
    state: str("state") || null,
    customer: str("customer") || null,
    payment: str("payment") === "COD" || str("payment") === "PREPAID" ? (str("payment") as "COD" | "PREPAID") : null,
    demo: str("demo") === "1",
  };
  const keep = Object.fromEntries(
    Object.entries({ preset: range.preset, from: range.from, to: range.to, gst: mode, courier: filters.courierId, carrier: filters.carrier, category: filters.category, sku: filters.sku, state: filters.state, customer: filters.customer, payment: filters.payment, demo: filters.demo ? "1" : null }).filter(([, v]) => v),
  ) as Record<string, string>;
  return { range, mode, filters, keep, str };
}
