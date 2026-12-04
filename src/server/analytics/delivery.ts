/**
 * Delivery & selling-charge analytics (pure: unit-tested with hand-calculated orders).
 *
 * One fact per order (= a non-cancelled shipment). The selling side comes from the linked Shopify
 * order (current values, so refunds and returns are already taken off) or, without one, from the
 * shipment's order value. Courier charges come from shipment_charges: actual (charges report /
 * remittance deductions) beats the quote at booking beats an estimate from today's rates.
 *
 * Revenue rule: RTO and lost / damaged orders count as ₹0 sales. A customer return (reverse pickup)
 * counts what Shopify still shows after the refund (₹0 when there is no Shopify order).
 *
 * Product cost / COGS / product margin are deliberately NOT part of this module (removed
 * 2026-12-04; products.cost_price and other_costs stay in the database, unused).
 */

export type Payment = "PREPAID" | "COD";
export type Bucket = "DELIVERED" | "RTO" | "RETURNED" | "LOST" | "IN_TRANSIT";
export type Basis = "ACTUAL" | "QUOTED" | "ESTIMATED" | "NONE";

export interface OrderFact {
  shipmentId: string;
  orderNo: string | null;
  awb: string | null;
  day: string; // yyyy-mm-dd (India)
  customer: string | null;
  state: string | null;
  postalCode: string | null;
  /** Who carried it (brand), e.g. "Delhivery" for a Delhivery parcel booked through Shipway. */
  carrier: string;
  paymentType: Payment;
  status: string;
  weightKg: number;
  selling: {
    source: "shopify" | "shipment";
    /** Products after discount, before shipping (incl. GST when prices include it). */
    sellingPrice: number;
    discount: number;
    shippingCharged: number;
    gstCollected: number;
    finalOrderValue: number;
    /** Charged when the order was placed: gateway / Shopify fees are on this. */
    chargedAtOrder: number;
  };
  charges: {
    freight: number;
    cod: number;
    rto: number;
    reverse: number;
    weightDiscrepancy: number;
    fuel: number;
    other: number;
    /** Explicit GST lines (charges report / quote breakdown). */
    gst: number;
    basis: Basis;
    /** The amounts already include GST (Delhivery / Ekart rates) and there is no GST line. */
    includeGst: boolean;
  };
}

export interface ChargeSettings {
  gatewayFeePercent: number;
  gatewayFixedFee: number;
  shopifyFeePercent: number;
  gstPercent: number;
  alertPercent: number;
}

export const DEFAULT_CHARGE_SETTINGS: ChargeSettings = { gatewayFeePercent: 0, gatewayFixedFee: 0, shopifyFeePercent: 0, gstPercent: 18, alertPercent: 15 };

/** One order with every charge worked out. */
export interface OrderRow {
  shipmentId: string;
  orderNo: string | null;
  awb: string | null;
  day: string;
  customer: string | null;
  state: string | null;
  postalCode: string | null;
  carrier: string;
  paymentType: Payment;
  status: string;
  bucket: Bucket;
  weightKg: number;
  source: "shopify" | "shipment";
  basis: Basis;
  /** Courier charges that are estimates (today's rates, or RTO freight assumed = forward freight). */
  estimated: boolean;
  /** The order's own selling price (used for price bands), whatever happened to it. */
  listedPrice: number;
  // selling side, as counted (RTO / lost = 0)
  sellingPrice: number;
  discount: number;
  shippingCharged: number;
  gstCollected: number;
  finalOrderValue: number;
  // delivery charges (excl. GST) + GST on them
  freight: number;
  codCharge: number;
  rtoFreight: number;
  reverseFreight: number;
  otherCharges: number;
  courierGst: number;
  totalDeliveryCost: number;
  // selling charges
  gatewayFee: number;
  shopifyFee: number;
  feesGst: number;
  totalSellingCharges: number;
  netRealisation: number;
  deliveryCostPct: number | null;
  roiPct: number | null;
  rtoLoss: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number, d: number) => (d ? r2((n / d) * 100) : null);
const div = (n: number, d: number) => (d ? r2(n / d) : null);

export function bucketOf(status: string, reverse: number): Bucket | null {
  if (status === "CANCELLED") return null;
  if (status === "RTO_INITIATED" || status === "RTO_DELIVERED") return "RTO";
  if (status === "LOST" || status === "DAMAGED") return "LOST";
  if (reverse > 0) return "RETURNED";
  if (status === "DELIVERED") return "DELIVERED";
  return "IN_TRANSIT";
}

export const BUCKET_LABEL: Record<Bucket, string> = { DELIVERED: "Delivered", RTO: "RTO", RETURNED: "Returned (reverse pickup)", LOST: "Lost / damaged", IN_TRANSIT: "In transit" };

/** All charges of one order. Null for cancelled orders (they are left out everywhere). */
export function computeOrder(f: OrderFact, s: ChargeSettings): OrderRow | null {
  const c = f.charges;
  const bucket = bucketOf(f.status, c.reverse);
  if (!bucket) return null;
  const g = s.gstPercent / 100;

  // RTO freight: the courier's figure, else (returned parcel without one) the forward freight, estimated.
  const rtoAssumed = bucket === "RTO" && c.rto <= 0;
  const raw = { freight: c.freight, cod: c.cod, rto: rtoAssumed ? c.freight : c.rto, reverse: c.reverse, other: c.weightDiscrepancy + c.fuel + c.other };
  const rawSum = raw.freight + raw.cod + raw.rto + raw.reverse + raw.other;
  let base = raw;
  let courierGst: number;
  if (c.gst > 0) {
    // GST lines given: amounts are before GST. An assumed RTO freight gets GST at the set rate.
    courierGst = c.gst + (rtoAssumed ? raw.rto * g : 0);
  } else if (c.includeGst) {
    // Rates that include GST: take it out so it can be shown separately.
    base = { freight: raw.freight / (1 + g), cod: raw.cod / (1 + g), rto: raw.rto / (1 + g), reverse: raw.reverse / (1 + g), other: raw.other / (1 + g) };
    courierGst = rawSum - rawSum / (1 + g);
  } else {
    courierGst = rawSum * g;
  }
  const baseSum = base.freight + base.cod + base.rto + base.reverse + base.other;
  const totalDeliveryCost = r2(baseSum + courierGst);

  // Gateway and Shopify fees: prepaid orders only (COD is collected by the courier).
  const prepaid = f.paymentType === "PREPAID";
  const feeBase = f.selling.chargedAtOrder || f.selling.finalOrderValue;
  const gatewayFee = prepaid ? r2((feeBase * s.gatewayFeePercent) / 100 + s.gatewayFixedFee) : 0;
  const shopifyFee = prepaid ? r2((feeBase * s.shopifyFeePercent) / 100) : 0;
  const feesGst = r2((gatewayFee + shopifyFee) * g);
  const totalSellingCharges = r2(totalDeliveryCost + gatewayFee + shopifyFee + feesGst);

  // Revenue: RTO and lost orders count as ₹0; a return without a Shopify order too (refunded).
  const zero = bucket === "RTO" || bucket === "LOST" || (bucket === "RETURNED" && f.selling.source !== "shopify");
  const sel = zero ? { sellingPrice: 0, discount: 0, shippingCharged: 0, gstCollected: 0, finalOrderValue: 0 } : f.selling;
  const netRealisation = r2(sel.finalOrderValue - sel.gstCollected - totalSellingCharges);

  // RTO loss: forward + RTO freight and the GST on both.
  const rtoBase = bucket === "RTO" ? base.freight + base.rto : 0;
  const rtoLoss = bucket === "RTO" ? r2(rtoBase + (baseSum ? (courierGst * rtoBase) / baseSum : 0)) : 0;

  return {
    shipmentId: f.shipmentId,
    orderNo: f.orderNo,
    awb: f.awb,
    day: f.day,
    customer: f.customer,
    state: f.state,
    postalCode: f.postalCode,
    carrier: f.carrier,
    paymentType: f.paymentType,
    status: f.status,
    bucket,
    weightKg: f.weightKg,
    source: f.selling.source,
    basis: c.basis,
    estimated: c.basis === "ESTIMATED" || rtoAssumed,
    listedPrice: r2(f.selling.sellingPrice),
    sellingPrice: r2(sel.sellingPrice),
    discount: r2(sel.discount),
    shippingCharged: r2(sel.shippingCharged),
    gstCollected: r2(sel.gstCollected),
    finalOrderValue: r2(sel.finalOrderValue),
    freight: r2(base.freight),
    codCharge: r2(base.cod),
    rtoFreight: r2(base.rto),
    reverseFreight: r2(base.reverse),
    otherCharges: r2(base.other),
    courierGst: r2(courierGst),
    totalDeliveryCost,
    gatewayFee,
    shopifyFee,
    feesGst,
    totalSellingCharges,
    netRealisation,
    deliveryCostPct: pct(totalDeliveryCost, sel.sellingPrice),
    roiPct: pct(netRealisation - totalSellingCharges, totalSellingCharges),
    rtoLoss,
  };
}

export interface Summary {
  orders: number;
  delivered: number;
  rto: number;
  returned: number;
  lost: number;
  inTransit: number;
  deliveredPct: number | null;
  rtoPct: number | null;
  sales: number;
  discount: number;
  shippingCharged: number;
  gstCollected: number;
  finalOrderValue: number;
  freight: number;
  codCharges: number;
  rtoFreight: number;
  reverseFreight: number;
  otherCharges: number;
  courierGst: number;
  totalDeliveryCost: number;
  gatewayFees: number;
  shopifyFees: number;
  feesGst: number;
  totalSellingCharges: number;
  netRealisation: number;
  deliveryCostPct: number | null;
  shippingRecoveryPct: number | null;
  roiPct: number | null;
  costPerOrder: number | null;
  costPerDelivered: number | null;
  costPerKg: number | null;
  sellingChargesPerOrder: number | null;
  rtoLoss: number;
  weightKg: number;
  estimatedOrders: number;
  noCostOrders: number;
  /** Shopify orders with a value but no tax recorded in Shopify (GST collected shows ₹0). */
  noGstOrders: number;
}

/** Totals and ratios over a set of orders. Ratios are of the totals (not averages of order ratios). */
export function summarise(rows: OrderRow[]): Summary {
  const sum = (f: (r: OrderRow) => number) => r2(rows.reduce((n, r) => n + f(r), 0));
  const count = (b: Bucket) => rows.filter((r) => r.bucket === b).length;
  const delivered = count("DELIVERED");
  const rto = count("RTO");
  const tdc = sum((r) => r.totalDeliveryCost);
  const tsc = sum((r) => r.totalSellingCharges);
  const nr = sum((r) => r.netRealisation);
  const sales = sum((r) => r.sellingPrice);
  const weight = sum((r) => r.weightKg);
  return {
    orders: rows.length,
    delivered,
    rto,
    returned: count("RETURNED"),
    lost: count("LOST"),
    inTransit: count("IN_TRANSIT"),
    deliveredPct: pct(delivered, rows.length),
    rtoPct: pct(rto, delivered + rto),
    sales,
    discount: sum((r) => r.discount),
    shippingCharged: sum((r) => r.shippingCharged),
    gstCollected: sum((r) => r.gstCollected),
    finalOrderValue: sum((r) => r.finalOrderValue),
    freight: sum((r) => r.freight),
    codCharges: sum((r) => r.codCharge),
    rtoFreight: sum((r) => r.rtoFreight),
    reverseFreight: sum((r) => r.reverseFreight),
    otherCharges: sum((r) => r.otherCharges),
    courierGst: sum((r) => r.courierGst),
    totalDeliveryCost: tdc,
    gatewayFees: sum((r) => r.gatewayFee),
    shopifyFees: sum((r) => r.shopifyFee),
    feesGst: sum((r) => r.feesGst),
    totalSellingCharges: tsc,
    netRealisation: nr,
    deliveryCostPct: pct(tdc, sales),
    shippingRecoveryPct: pct(sum((r) => r.shippingCharged), tdc),
    roiPct: pct(nr - tsc, tsc),
    costPerOrder: div(tdc, rows.length),
    costPerDelivered: div(tdc, delivered),
    costPerKg: div(tdc, weight),
    sellingChargesPerOrder: div(tsc, rows.length),
    rtoLoss: sum((r) => r.rtoLoss),
    weightKg: weight,
    estimatedOrders: rows.filter((r) => r.estimated).length,
    noCostOrders: rows.filter((r) => r.basis === "NONE").length,
    noGstOrders: rows.filter((r) => r.source === "shopify" && r.finalOrderValue > 0 && r.gstCollected === 0).length,
  };
}

export interface Group {
  key: string;
  label: string;
  summary: Summary;
}

/** Summaries per group, in first-seen order of the keys (callers sort). */
export function groupBy(rows: OrderRow[], keyOf: (r: OrderRow) => string, labelOf: (k: string) => string = (k) => k): Group[] {
  const m = new Map<string, OrderRow[]>();
  for (const r of rows) {
    const k = keyOf(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return [...m].map(([key, rs]) => ({ key, label: labelOf(key), summary: summarise(rs) }));
}

/** Selling-price bands (₹, the order's own selling price). */
export const PRICE_BANDS = [
  { key: "a", label: "₹0–500", max: 500 },
  { key: "b", label: "₹500–1,000", max: 1000 },
  { key: "c", label: "₹1,000–2,000", max: 2000 },
  { key: "d", label: "₹2,000+", max: Infinity },
] as const;
export const priceBand = (r: OrderRow) => PRICE_BANDS.find((b) => r.listedPrice < b.max)!.key;

/** Weight slabs (kg, dead weight). */
export const WEIGHT_SLABS = [
  { key: "a", label: "Up to 0.5 kg", max: 0.5 },
  { key: "b", label: "0.5–1 kg", max: 1 },
  { key: "c", label: "1–2 kg", max: 2 },
  { key: "d", label: "2–5 kg", max: 5 },
  { key: "e", label: "5–10 kg", max: 10 },
  { key: "f", label: "Over 10 kg", max: Infinity },
] as const;
export const weightSlab = (r: OrderRow) => WEIGHT_SLABS.find((b) => r.weightKg <= b.max)!.key;

export type Grain = "day" | "week" | "month";
/** Time bucket of a day: the day, the Monday of its week, or the 1st of its month. */
export function periodKey(day: string, grain: Grain): string {
  if (grain === "month") return `${day.slice(0, 7)}-01`;
  if (grain === "day") return day;
  const d = new Date(`${day}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(d.getTime() - back * 86_400_000).toISOString().slice(0, 10);
}
export function periodLabel(key: string, grain: Grain): string {
  const d = new Date(`${key}T00:00:00Z`);
  if (grain === "month") return d.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
  const label = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return grain === "week" ? `Week of ${label}` : label;
}
/** A sensible default grain for a period length. */
export const grainFor = (days: number): Grain => (days <= 31 ? "day" : days <= 120 ? "week" : "month");

/** Cost-breakdown parts (donut), fixed order. */
export function costParts(s: Summary): { name: string; value: number }[] {
  return [
    { name: "Forward freight", value: s.freight },
    { name: "COD charges", value: s.codCharges },
    { name: "RTO freight", value: s.rtoFreight },
    { name: "Reverse freight", value: s.reverseFreight },
    { name: "GST", value: r2(s.courierGst + s.feesGst) },
    { name: "Gateway / Shopify fees", value: r2(s.gatewayFees + s.shopifyFees) },
    { name: "Other courier charges", value: s.otherCharges },
  ];
}

export interface Insights {
  overLimit: OrderRow[];
  overLimitCount: number;
  rtoLossByCourier: { name: string; value: number }[];
  lowestRoiStates: { name: string; value: number; orders: number }[];
}

/** Alerts: orders over the delivery-cost limit, couriers losing most to RTO, states with the lowest ROI. */
export function insights(rows: OrderRow[], limitPct: number): Insights {
  const over = rows.filter((r) => r.deliveryCostPct !== null && r.deliveryCostPct > limitPct).sort((a, b) => b.deliveryCostPct! - a.deliveryCostPct!);
  const byCourier = groupBy(rows, (r) => r.carrier)
    .filter((g) => g.summary.rtoLoss > 0)
    .sort((a, b) => b.summary.rtoLoss - a.summary.rtoLoss)
    .slice(0, 3)
    .map((g) => ({ name: g.label, value: g.summary.rtoLoss }));
  // States with a few orders at least, so one unlucky parcel doesn't top the list.
  const byState = groupBy(rows.filter((r) => r.state), (r) => r.state!)
    .filter((g) => g.summary.orders >= 3 && g.summary.roiPct !== null)
    .sort((a, b) => a.summary.roiPct! - b.summary.roiPct!)
    .slice(0, 3)
    .map((g) => ({ name: g.label, value: g.summary.roiPct!, orders: g.summary.orders }));
  return { overLimit: over.slice(0, 20), overLimitCount: over.length, rtoLossByCourier: byCourier, lowestRoiStates: byState };
}

/** % change from the previous period (null when there is nothing to compare with). */
export function change(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return r2(((current - previous) / Math.abs(previous)) * 100);
}

/** The period of the same length just before [from, to] (yyyy-mm-dd, inclusive). */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T00:00:00Z`);
  const len = Math.round((t - f) / 86_400_000) + 1;
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(f - len * 86_400_000), to: iso(f - 86_400_000) };
}

/** How each number is calculated (shown on hover / focus on its card). */
export const FORMULAS = {
  orders: "Shipments in the period, except cancelled ones. One shipment = one order.",
  delivered: "Orders whose shipment is delivered (and not returned with a reverse pickup).",
  rto: "Orders returned to origin (RTO initiated or RTO delivered).",
  sales: "Selling price (products after discount, before shipping) of the orders. RTO and lost orders count as ₹0; returns count what is left after the refund.",
  totalDeliveryCost: "Forward freight + COD charges + RTO freight + reverse freight + other courier charges (weight discrepancy, fuel, NDR re-attempts) + GST on these.",
  totalSellingCharges: "Total delivery cost + payment gateway fees + Shopify fees + GST on those fees. Gateway and Shopify fees apply to prepaid orders.",
  netRealisation: "Final order value − GST collected − total selling charges.",
  deliveryCostPct: "Total delivery cost ÷ selling price × 100.",
  roiPct: "(Net realisation − total selling charges) ÷ total selling charges × 100: what each ₹1 of delivery and selling charges returned.",
  rtoLoss: "For RTO orders: forward freight + RTO freight + GST on both (their sale counts as ₹0).",
  shippingRecoveryPct: "Shipping charged to customers ÷ total delivery cost × 100.",
  costPerOrder: "Total delivery cost ÷ orders.",
  costPerDelivered: "Total delivery cost ÷ delivered orders.",
  costPerKg: "Total delivery cost ÷ total dead weight (kg).",
  codVsPrepaid: "Average total selling charges per COD order − per prepaid order.",
} as const;
