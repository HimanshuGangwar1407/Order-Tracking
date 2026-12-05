import { grainFor, type Channel, type Grain, type OrderStatus, type OrderUnit } from "./model";
import { isAddressIssue, type AddressStatus } from "./address";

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
      return { from: `${py}-${pad(pm)}-01`, to: ist(Date.parse(`${today.slice(0, 7)}-01T12:00:00+05:30`) - DAY), preset };
    }
    case "custom":
      if (okDate(from) && okDate(to)) return from <= to ? { from, to, preset } : { from: to, to: from, preset };
      break;
  }
  return { from: ist(now - 29 * DAY), to: today, preset: "30d" };
}

export const CHANNELS: [Channel | "", string][] = [
  ["", "All channels"],
  ["WEBSITE", "Website (Shopify)"],
  ["DIRECT", "Direct / Phone"],
];
export const STATUS_OPTIONS: [OrderStatus, string][] = [
  ["DELIVERED", "Delivered"],
  ["IN_TRANSIT", "In transit"],
  ["RTO", "RTO"],
  ["RETURNED", "Customer return"],
  ["LOST", "Lost / damaged"],
  ["FULFILLED_NO_COURIER", "Fulfilled, no courier data"],
  ["NOT_SHIPPED", "Not shipped"],
  ["CANCELLED", "Cancelled"],
];
/** What a card opens in the order list. */
export const SHOW = ["orders", "fulfilled", "delivered", "in_transit", "cancelled", "refunds", "returns", "rto", "customer_returns", "estimated", "address", "probable"] as const;
export type Show = (typeof SHOW)[number];

export interface ViewFilters {
  channel: Channel | null;
  carrier: string | null;
  payment: "PREPAID" | "COD" | null;
  state: string | null;
  status: OrderStatus | null;
}

/** URL search params → period, filters, chart grain, cost-date mode, drill-down, and the params to keep. */
export function parseAnalyticsParams(sp: Record<string, string | string[] | undefined>, now = Date.now()) {
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).slice(0, 120) : "");
  const range = rangeFor(str("preset") || (okDate(sp.from) ? "custom" : "30d"), sp.from, sp.to, now);
  const filters: ViewFilters = {
    channel: str("channel") === "WEBSITE" || str("channel") === "DIRECT" ? (str("channel") as Channel) : null,
    carrier: str("carrier").replace(/[^\p{L}\p{N} .&-]/gu, "").trim().slice(0, 60) || null,
    payment: str("payment") === "COD" || str("payment") === "PREPAID" ? (str("payment") as "COD" | "PREPAID") : null,
    state: str("state") || null,
    status: STATUS_OPTIONS.some(([k]) => k === str("status")) ? (str("status") as OrderStatus) : null,
  };
  const days = Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / DAY) + 1;
  const grain: Grain = str("grain") === "day" || str("grain") === "week" || str("grain") === "month" ? (str("grain") as Grain) : grainFor(days);
  const costsByOrderDate = str("costdate") === "order";
  const show: Show | null = (SHOW as readonly string[]).includes(str("show")) ? (str("show") as Show) : null;
  const demo = str("demo") === "1";
  const keep = Object.fromEntries(
    Object.entries({ preset: range.preset, from: range.from, to: range.to, channel: filters.channel, carrier: filters.carrier, payment: filters.payment, state: filters.state, status: filters.status, grain: str("grain") ? grain : null, costdate: costsByOrderDate ? "order" : null, demo: demo ? "1" : null }).filter(([, v]) => v),
  ) as Record<string, string>;
  return { range, filters, grain, costsByOrderDate, show, demo, keep };
}

/** Orders matching the filters (every card, chart and table uses the same set). */
export function applyFilters(units: OrderUnit[], f: ViewFilters): OrderUnit[] {
  return units.filter(
    (u) =>
      (!f.channel || u.channel === f.channel) &&
      (!f.carrier || u.shipments.some((s) => s.carrier === f.carrier)) &&
      (!f.payment || u.paymentType === f.payment) &&
      (!f.state || u.state === f.state) &&
      (!f.status || u.status === f.status),
  );
}

/** The orders a card stands for (drill-down). */
export function showFilter(show: Show, addressOf: (u: OrderUnit) => AddressStatus): (u: OrderUnit) => boolean {
  switch (show) {
    case "orders":
      return (u) => !u.cancelled;
    case "fulfilled":
      return (u) => u.fulfilled;
    case "delivered":
      return (u) => u.status === "DELIVERED";
    case "in_transit":
      return (u) => u.status === "IN_TRANSIT";
    case "cancelled":
      return (u) => u.cancelled;
    case "refunds":
      return (u) => u.refunds.length > 0;
    case "returns":
      return (u) => u.returnKind !== null;
    case "rto":
      return (u) => u.returnKind === "RTO";
    case "customer_returns":
      return (u) => u.returnKind === "CUSTOMER";
    case "estimated":
      return (u) => u.shipments.some((s) => s.estimated);
    case "address":
      return (u) => isAddressIssue(addressOf(u));
    case "probable":
      return (u) => u.matchStatus === "PROBABLE";
  }
}
