/**
 * Analytics calculations (pure: unit-tested with known samples). Inputs are fact rows (one per
 * shipment / product line) from the analytics materialised views, plus imported sales and the
 * other monthly costs entered in Settings.
 *
 * Definitions (also shown on hover via FORMULAS):
 * - Booked sales: order value of every shipment except cancelled ones, plus imported sales.
 * - Delivered (realised) sales: order value of delivered shipments, plus imported sales.
 * - Shipping spend: everything couriers charge: freight + fuel + GST on charges + weight
 *   discrepancy + other + COD charges + RTO / reverse charges (non-cancelled shipments).
 * - Return costs: forward shipping of returned (RTO) shipments + RTO / reverse charges + the value
 *   of lost / damaged shipments (product cost when known, else the order value excl. GST).
 * - Gross profit = delivered sales − product cost of delivered shipments − forward shipping of all
 *   shipments − RTO / reverse charges − lost / damaged value − COD charges.
 * - Net profit = gross profit − other monthly costs. Margin = net ÷ delivered sales.
 *   ROI = net profit ÷ total costs × 100.
 * - RTO % = RTO shipments ÷ (delivered + RTO shipments) × 100 (shipments that reached an end).
 */

export type GstMode = "incl" | "excl";

export interface ShipmentFact {
  shipmentId: string;
  day: string; // yyyy-mm-dd
  month: string; // yyyy-mm-01
  courierId: string | null;
  payerId: string | null;
  carrierName: string | null;
  state: string | null;
  city: string | null;
  postalCode: string | null;
  customer: string | null;
  paymentType: "PREPAID" | "COD";
  status: string;
  orderValue: number;
  valuesIncludeGst: boolean;
  gstPercent: number;
  weightKg: number;
  units: number;
  productCost: number;
  productCostKnown: boolean;
  freight: number;
  codCharge: number;
  fuel: number;
  gstOnCharges: number;
  weightDiscrepancy: number;
  rtoCharge: number;
  reverseCharge: number;
  otherCharge: number;
  costBasis: "ACTUAL" | "QUOTED" | "ESTIMATED" | "NONE";
  bookingPrice: number | null;
  bookingCheapestPrice: number | null;
  rtoReason: string | null;
  codStatus: string | null;
  codAmount: number | null;
  collectedAt: string | null;
  remittedAt: string | null;
  remittedAmount: number | null;
}

export interface ItemFact {
  shipmentId: string;
  sku: string;
  name: string;
  category: string;
  qty: number;
  lineValue: number;
  lineCost: number | null;
  costKnown: boolean;
}

export interface ExternalSale {
  orderNo: string;
  day: string;
  customer: string | null;
  state: string | null;
  city: string | null;
  paymentType: "PREPAID" | "COD" | null;
  sku: string;
  product: string | null;
  category: string | null;
  qty: number;
  value: number;
  valuesIncludeGst: boolean;
  gstPercent: number;
  cost: number | null;
}

export interface OtherCost {
  month: string; // yyyy-mm-01
  category: string;
  amount: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = <T>(xs: T[], f: (x: T) => number) => r2(xs.reduce((n, x) => n + f(x), 0));
const pct = (n: number, d: number) => (d ? r2((n / d) * 100) : null);
const div = (n: number, d: number) => (d ? r2(n / d) : null);

/** A value with or without GST. */
export function withGst(value: number, includesGst: boolean, gstPercent: number, mode: GstMode): number {
  if (mode === "incl") return includesGst ? value : r2(value * (1 + gstPercent / 100));
  return includesGst ? r2(value / (1 + gstPercent / 100)) : value;
}

export const isDelivered = (s: string) => s === "DELIVERED";
export const isRto = (s: string) => s === "RTO_INITIATED" || s === "RTO_DELIVERED";
export const isCancelled = (s: string) => s === "CANCELLED";
export const isLostOrDamaged = (s: string) => s === "LOST" || s === "DAMAGED";

/** Forward shipping of one shipment: freight + fuel + GST on charges + weight discrepancy + other. */
export const forwardShipping = (f: ShipmentFact) => r2(f.freight + f.fuel + f.gstOnCharges + f.weightDiscrepancy + f.otherCharge);
/** Everything the courier charges for one shipment. */
export const shippingSpend = (f: ShipmentFact) => r2(forwardShipping(f) + f.codCharge + f.rtoCharge + f.reverseCharge);
const orderValue = (f: ShipmentFact, mode: GstMode) => withGst(f.orderValue, f.valuesIncludeGst, f.gstPercent, mode);
const externalValue = (e: ExternalSale, mode: GstMode) => withGst(e.value, e.valuesIncludeGst, e.gstPercent, mode);
/** Value lost with a lost / damaged shipment: its product cost when known, else its order value excl. GST. */
export const lostValue = (f: ShipmentFact) => (f.productCostKnown ? f.productCost : withGst(f.orderValue, f.valuesIncludeGst, f.gstPercent, "excl"));

export interface Metrics {
  // sales
  bookedSales: number;
  deliveredSales: number;
  orders: number;
  deliveredOrders: number;
  units: number;
  aov: number | null;
  prepaidSales: number;
  codSales: number;
  externalSales: number;
  // shipping
  shippingSpend: number;
  forwardShipping: number;
  codCharges: number;
  weightDiscrepancy: number;
  costPerOrder: number | null;
  costPerKg: number | null;
  shippingPctOfSales: number | null;
  savings: number;
  savingsOrders: number;
  // returns
  rtoCount: number;
  rtoPct: number | null;
  returnCost: number;
  lostDamagedCount: number;
  lostDamagedValue: number;
  // profit
  productCost: number;
  otherCosts: number;
  grossProfit: number;
  netProfit: number;
  marginPct: number | null;
  roiPct: number | null;
  profitPerOrder: number | null;
  totalCosts: number;
  // data quality
  shipmentsWithoutCost: number;
  shipmentsWithEstimatedCost: number;
  deliveredWithoutProductCost: number;
}

/**
 * All metrics for a set of shipments (already filtered to the period / filters), imported sales
 * and the other costs of the period.
 */
export function computeMetrics(facts: ShipmentFact[], external: ExternalSale[], otherCosts: OtherCost[], mode: GstMode): Metrics {
  const live = facts.filter((f) => !isCancelled(f.status));
  const delivered = live.filter((f) => isDelivered(f.status));
  const rto = live.filter((f) => isRto(f.status));
  const lost = live.filter((f) => isLostOrDamaged(f.status));

  const externalSales = sum(external, (e) => externalValue(e, mode));
  const bookedSales = r2(sum(live, (f) => orderValue(f, mode)) + externalSales);
  const deliveredSales = r2(sum(delivered, (f) => orderValue(f, mode)) + externalSales);
  const externalOrders = new Set(external.map((e) => e.orderNo)).size;
  const orders = live.length + externalOrders;
  const units = sum(live, (f) => f.units) + sum(external, (e) => e.qty);

  const fwd = sum(live, forwardShipping);
  const codCharges = sum(live, (f) => f.codCharge);
  const spend = sum(live, shippingSpend);
  const weight = sum(live, (f) => f.weightKg);
  const withBoth = live.filter((f) => f.bookingPrice !== null && f.bookingCheapestPrice !== null);

  const rtoAndReverse = sum(live, (f) => f.rtoCharge + f.reverseCharge);
  const lostDamagedValue = sum(lost, lostValue);
  const returnCost = r2(sum(rto, forwardShipping) + rtoAndReverse + lostDamagedValue);

  const productCost = r2(sum(delivered, (f) => f.productCost) + sum(external, (e) => e.cost ?? 0));
  const other = sum(otherCosts, (c) => c.amount);
  const grossProfit = r2(deliveredSales - productCost - fwd - rtoAndReverse - lostDamagedValue - codCharges);
  const netProfit = r2(grossProfit - other);
  const totalCosts = r2(productCost + fwd + rtoAndReverse + lostDamagedValue + codCharges + other);

  return {
    bookedSales,
    deliveredSales,
    orders,
    deliveredOrders: delivered.length + externalOrders,
    units,
    aov: div(bookedSales, orders),
    prepaidSales: r2(sum(live.filter((f) => f.paymentType === "PREPAID"), (f) => orderValue(f, mode)) + sum(external.filter((e) => e.paymentType !== "COD"), (e) => externalValue(e, mode))),
    codSales: r2(sum(live.filter((f) => f.paymentType === "COD"), (f) => orderValue(f, mode)) + sum(external.filter((e) => e.paymentType === "COD"), (e) => externalValue(e, mode))),
    externalSales,
    shippingSpend: spend,
    forwardShipping: fwd,
    codCharges,
    weightDiscrepancy: sum(live, (f) => f.weightDiscrepancy),
    costPerOrder: div(spend, live.length),
    costPerKg: div(spend, weight),
    shippingPctOfSales: pct(spend, bookedSales),
    savings: sum(withBoth, (f) => f.bookingPrice! - f.bookingCheapestPrice!),
    savingsOrders: withBoth.length,
    rtoCount: rto.length,
    rtoPct: pct(rto.length, delivered.length + rto.length),
    returnCost,
    lostDamagedCount: lost.length,
    lostDamagedValue,
    productCost,
    otherCosts: other,
    grossProfit,
    netProfit,
    marginPct: pct(netProfit, deliveredSales),
    roiPct: pct(netProfit, totalCosts),
    profitPerOrder: div(netProfit, delivered.length + externalOrders),
    totalCosts,
    shipmentsWithoutCost: live.filter((f) => f.costBasis === "NONE").length,
    shipmentsWithEstimatedCost: live.filter((f) => f.costBasis === "ESTIMATED").length,
    deliveredWithoutProductCost: delivered.filter((f) => !f.productCostKnown).length,
  };
}

/** % change from the previous period (null when there is nothing to compare with). */
export function change(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return r2(((current - previous) / Math.abs(previous)) * 100);
}

/** The period of the same length just before [from, to] (yyyy-mm-dd, inclusive). */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const DAY = 86_400_000;
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T00:00:00Z`);
  const len = Math.round((t - f) / DAY) + 1;
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(f - len * DAY), to: iso(f - DAY) };
}

/** Same months one year earlier (year-over-year). */
export function previousYear(from: string, to: string): { from: string; to: string } {
  const back = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
  const fixLeap = (d: string) => (d.endsWith("-02-29") ? `${d.slice(0, 8)}28` : d);
  return { from: fixLeap(back(from)), to: fixLeap(back(to)) };
}

/** Indian financial year (April–March) containing `day`. */
export function financialYear(day: string): { from: string; to: string; label: string } {
  const y = Number(day.slice(0, 4));
  const start = Number(day.slice(5, 7)) >= 4 ? y : y - 1;
  return { from: `${start}-04-01`, to: `${start + 1}-03-31`, label: `FY ${start}-${String(start + 1).slice(2)}` };
}

export interface GroupRow {
  key: string;
  label: string;
  metrics: Metrics;
}

/**
 * Metrics per group (month, courier, state, customer, payment…). Other costs only belong to
 * months: for other groupings they are left out (profit there is gross of overheads).
 */
export function groupMetrics(facts: ShipmentFact[], external: ExternalSale[], otherCosts: OtherCost[], mode: GstMode, by: (f: ShipmentFact) => string | null, byExternal: ((e: ExternalSale) => string | null) | null, label: (k: string) => string = (k) => k, monthly = false): GroupRow[] {
  const keys = new Set<string>();
  const gf = new Map<string, ShipmentFact[]>();
  for (const f of facts) {
    const k = by(f) ?? "—";
    keys.add(k);
    gf.set(k, [...(gf.get(k) ?? []), f]);
  }
  const ge = new Map<string, ExternalSale[]>();
  if (byExternal)
    for (const e of external) {
      const k = byExternal(e) ?? "—";
      keys.add(k);
      ge.set(k, [...(ge.get(k) ?? []), e]);
    }
  return [...keys].map((k) => ({ key: k, label: label(k), metrics: computeMetrics(gf.get(k) ?? [], ge.get(k) ?? [], monthly ? otherCosts.filter((c) => c.month === k) : [], mode) }));
}

export interface ProductRow {
  sku: string;
  name: string;
  category: string;
  units: number;
  sales: number;
  cost: number | null;
  /** Sales − product cost of delivered lines (shipping is per shipment, so not split here). */
  contribution: number | null;
  rtoUnits: number;
}

/** Sales, units, cost and contribution per product (delivered lines count for cost and contribution). */
export function productBreakdown(items: ItemFact[], facts: ShipmentFact[], external: ExternalSale[], mode: GstMode): ProductRow[] {
  const factBy = new Map(facts.map((f) => [f.shipmentId, f]));
  const rows = new Map<string, ProductRow & { allKnown: boolean; deliveredSales: number }>();
  const get = (sku: string, name: string, category: string) => {
    const r = rows.get(sku) ?? { sku, name, category, units: 0, sales: 0, cost: 0, contribution: 0, rtoUnits: 0, allKnown: true, deliveredSales: 0 };
    rows.set(sku, r);
    return r;
  };
  for (const i of items) {
    const f = factBy.get(i.shipmentId);
    if (!f || isCancelled(f.status)) continue;
    const r = get(i.sku, i.name, i.category);
    const value = withGst(i.lineValue, f.valuesIncludeGst, f.gstPercent, mode);
    r.units += i.qty;
    r.sales = r2(r.sales + value);
    if (isRto(f.status)) r.rtoUnits += i.qty;
    if (isDelivered(f.status)) {
      r.deliveredSales = r2(r.deliveredSales + value);
      if (i.costKnown && i.lineCost !== null) r.cost = r2((r.cost ?? 0) + i.lineCost);
      else r.allKnown = false;
    }
  }
  for (const e of external) {
    const r = get(e.sku || e.product || "—", e.product ?? e.sku, e.category ?? "Uncategorised");
    const value = externalValue(e, mode);
    r.units += e.qty;
    r.sales = r2(r.sales + value);
    r.deliveredSales = r2(r.deliveredSales + value);
    if (e.cost !== null) r.cost = r2((r.cost ?? 0) + e.cost);
    else r.allKnown = false;
  }
  return [...rows.values()].map(({ allKnown, deliveredSales, ...r }) => ({ ...r, cost: allKnown ? r.cost : null, contribution: allKnown ? r2(deliveredSales - (r.cost ?? 0)) : null }));
}

export interface CashFlowRow {
  month: string;
  codCollected: number;
  codRemitted: number;
  codPending: number;
  courierSpend: number;
}

/** Per month: COD collected (by delivery month), remitted (by remittance month), still pending, and money spent on couriers. */
export function cashFlow(facts: ShipmentFact[]): CashFlowRow[] {
  const m = (iso: string | null) => (iso ? `${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso)).slice(0, 7)}-01` : null);
  const rows = new Map<string, CashFlowRow>();
  const get = (month: string) => {
    const r = rows.get(month) ?? { month, codCollected: 0, codRemitted: 0, codPending: 0, courierSpend: 0 };
    rows.set(month, r);
    return r;
  };
  for (const f of facts) {
    if (isCancelled(f.status)) continue;
    get(f.month).courierSpend = r2(get(f.month).courierSpend + shippingSpend(f));
    if (f.codAmount === null || !f.collectedAt) continue;
    const collected = m(f.collectedAt)!;
    get(collected).codCollected = r2(get(collected).codCollected + f.codAmount);
    if (f.codStatus === "REMITTED" && f.remittedAt) {
      const rm = m(f.remittedAt)!;
      get(rm).codRemitted = r2(get(rm).codRemitted + (f.remittedAmount ?? f.codAmount));
    } else if (f.codStatus === "COLLECTED") {
      get(collected).codPending = r2(get(collected).codPending + f.codAmount);
    }
  }
  return [...rows.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** How each headline number is calculated (shown on hover). */
export const FORMULAS: Record<string, string> = {
  bookedSales: "Order value of every shipment except cancelled ones, plus imported sales.",
  deliveredSales: "Order value of delivered shipments, plus imported sales (realised sales).",
  orders: "Shipments except cancelled ones, plus imported orders.",
  aov: "Booked sales ÷ orders.",
  units: "Units in all non-cancelled shipments, plus imported units.",
  shippingSpend: "Freight + fuel + GST on charges + weight discrepancy + other + COD charges + RTO / reverse charges.",
  costPerOrder: "Shipping spend ÷ shipments (non-cancelled).",
  costPerKg: "Shipping spend ÷ total dead weight (kg).",
  shippingPctOfSales: "Shipping spend ÷ booked sales × 100.",
  savings: "Price paid − cheapest quote available at booking, for parcels booked in Send a Parcel.",
  rtoPct: "RTO shipments ÷ (delivered + RTO shipments) × 100.",
  returnCost: "Forward shipping of RTO shipments + RTO / reverse charges + value of lost / damaged shipments (product cost, else order value excl. GST).",
  grossProfit: "Delivered sales − product cost of delivered shipments − forward shipping (all shipments) − RTO / reverse charges − lost / damaged value − COD charges.",
  netProfit: "Gross profit − other monthly costs (Settings → Costs).",
  marginPct: "Net profit ÷ delivered sales × 100.",
  roiPct: "Net profit ÷ total costs × 100. Total costs = product cost + shipping + RTO / reverse + lost / damaged + COD charges + other costs.",
  profitPerOrder: "Net profit ÷ delivered orders.",
};
