/**
 * Order-level analytics with correct data sources (pure: unit-tested). See ANALYTICS_AUDIT.md.
 *
 * Every order belongs to one channel:
 *  - WEBSITE: a Shopify order (test orders never count). Selling data from Shopify only, as ordered;
 *    refunds count as negative amounts on the refund date; cancelled orders are left out of sales.
 *  - DIRECT: a courier shipment that matched no Shopify order (phone orders booked in the courier
 *    apps). Selling data from the shipment (declared / invoice value, COD amount, products).
 * Delivery data (both channels) comes from the courier shipments linked to the order: forward charges
 * (freight, COD, other, GST) and, kept apart, return charges (RTO freight + GST, reverse pickup + GST).
 * Charge basis: ACTUAL (courier billing file / remittance) > QUOTED (booking) > ESTIMATED (rates).
 * No product cost, COGS or product margin anywhere (removed 2026-12-04).
 */
import type { Address } from "./address";

export type Channel = "WEBSITE" | "DIRECT";
export type Basis = "ACTUAL" | "QUOTED" | "ESTIMATED" | "NONE";
export type OrderStatus = "DELIVERED" | "IN_TRANSIT" | "RTO" | "RETURNED" | "LOST" | "CANCELLED" | "FULFILLED_NO_COURIER" | "NOT_SHIPPED";

export interface ChargeSettings {
  gatewayFeePercent: number;
  gatewayFixedFee: number;
  shopifyFeePercent: number;
  gstPercent: number;
  alertPercent: number;
}
export const DEFAULT_CHARGE_SETTINGS: ChargeSettings = { gatewayFeePercent: 0, gatewayFixedFee: 0, shopifyFeePercent: 0, gstPercent: 18, alertPercent: 15 };

export interface ItemLine {
  /** Product key: SKU, else the normalised title / description. */
  key: string;
  sku: string | null;
  title: string;
  qty: number;
  unitPrice: number;
  fulfilledQty: number | null;
  /** Direct orders: the description wasn't mapped to one of your products yet. */
  unmapped?: boolean;
}

export interface ShipmentIn {
  id: string;
  awb: string | null;
  orderRef: string | null;
  carrier: string;
  courierId: string | null;
  day: string; // shipment date, IST yyyy-mm-dd
  status: string;
  weightKg: number;
  paymentType: "PREPAID" | "COD";
  declaredValue: number | null;
  codAmount: number | null;
  consignee: Address;
  items: ItemLine[];
  rtoReason: string | null;
  charges: { freight: number; cod: number; rto: number; reverse: number; weightDiscrepancy: number; fuel: number; other: number; gst: number; basis: Basis; includeGst: boolean };
}

export interface WebOrderIn {
  id: string;
  name: string;
  day: string; // order date, IST
  cancelled: boolean;
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  paymentType: "PREPAID" | "COD";
  gross: number;
  discounts: number;
  shipping: number;
  taxes: number;
  total: number;
  chargedAtOrder: number;
  address: Address;
  items: ItemLine[];
  refunds: { day: string; amount: number; note: string | null; items: { key: string; sku: string | null; title: string; qty: number; amount: number }[] }[];
  /** Carriers named on Shopify fulfillments (for "fulfilled, no courier shipment"). */
  fulfillmentCarriers: string[];
}

/** Charges of one shipment, worked out (GST split out, RTO estimate applied). */
export interface ShipmentCost {
  id: string;
  awb: string | null;
  carrier: string;
  courierId: string | null;
  day: string;
  status: string;
  weightKg: number;
  basis: Basis;
  estimated: boolean;
  rtoAssumed: boolean;
  freight: number;
  codCharge: number;
  other: number;
  forwardGst: number;
  forwardCost: number;
  rtoFreight: number;
  rtoGst: number;
  reverseFreight: number;
  reverseGst: number;
  returnCost: number;
  /** For RTO shipments: the forward freight (+ its GST) spent for nothing. */
  forwardLostOnRto: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const isRtoStatus = (s: string) => s === "RTO_INITIATED" || s === "RTO_DELIVERED";

export function shipmentCost(s: ShipmentIn, settings: ChargeSettings): ShipmentCost {
  const c = s.charges;
  const g = settings.gstPercent / 100;
  const rtoAssumed = isRtoStatus(s.status) && c.rto <= 0 && c.freight > 0;
  const raw = { freight: c.freight, cod: c.cod, other: c.weightDiscrepancy + c.fuel + c.other, rto: rtoAssumed ? c.freight : c.rto, reverse: c.reverse };
  type Parts = typeof raw;
  const keys = Object.keys(raw) as (keyof Parts)[];
  // Base (excl. GST) and GST of each part, so forward and return charges each carry their own GST:
  //  - billed GST lines: shared across the parts they were billed on, in proportion (an RTO freight
  //    we had to assume gets GST at the set rate);
  //  - GST-inclusive rates (Delhivery / Ekart quotes, estimates): GST taken out;
  //  - otherwise: GST added at the set rate.
  const base = { ...raw };
  const gst = { freight: 0, cod: 0, other: 0, rto: 0, reverse: 0 } as Parts;
  if (c.gst > 0) {
    const billed = keys.reduce((n, k) => n + (k === "rto" && rtoAssumed ? 0 : raw[k]), 0);
    for (const k of keys) gst[k] = k === "rto" && rtoAssumed ? raw.rto * g : billed ? (c.gst * raw[k]) / billed : 0;
  } else if (c.includeGst) {
    for (const k of keys) {
      base[k] = raw[k] / (1 + g);
      gst[k] = raw[k] - base[k];
    }
  } else {
    for (const k of keys) gst[k] = raw[k] * g;
  }
  const fwdBase = base.freight + base.cod + base.other;
  const forwardGst = gst.freight + gst.cod + gst.other;
  const rtoGst = gst.rto;
  const reverseGst = gst.reverse;
  const freightGst = gst.freight;
  return {
    id: s.id,
    awb: s.awb,
    carrier: s.carrier,
    courierId: s.courierId,
    day: s.day,
    status: s.status,
    weightKg: s.weightKg,
    basis: c.basis,
    estimated: c.basis === "ESTIMATED" || rtoAssumed,
    rtoAssumed,
    freight: r2(base.freight),
    codCharge: r2(base.cod),
    other: r2(base.other),
    forwardGst: r2(forwardGst),
    forwardCost: r2(fwdBase + forwardGst),
    rtoFreight: r2(base.rto),
    rtoGst: r2(rtoGst),
    reverseFreight: r2(base.reverse),
    reverseGst: r2(reverseGst),
    returnCost: r2(base.rto + rtoGst + base.reverse + reverseGst),
    forwardLostOnRto: isRtoStatus(s.status) ? r2(base.freight + freightGst) : 0,
  };
}

/** One order (either channel) with everything worked out. */
export interface OrderUnit {
  key: string; // web: shopify order id; direct: "s:" + shipment id
  channel: Channel;
  orderNo: string;
  day: string; // order date (IST)
  customer: string | null;
  state: string | null;
  paymentType: "PREPAID" | "COD";
  status: OrderStatus;
  cancelled: boolean;
  // selling (as ordered; refunds separately)
  gross: number;
  discounts: number;
  netSales: number;
  shipping: number;
  taxes: number;
  cancelledValue: number;
  refunds: { day: string; amount: number }[];
  /** Order-level product lines (units sold) and returned lines. */
  items: ItemLine[];
  returnedItems: { key: string; sku: string | null; title: string; qty: number; amount: number; reason: string | null }[];
  fulfilled: boolean;
  // delivery
  shipments: ShipmentCost[];
  // returns
  returnKind: "RTO" | "CUSTOMER" | null;
  returnedValue: number;
  /** RTO orders: product value never received (net of what Shopify already refunded). */
  rtoValueNotReceived: number;
  // fees (prepaid)
  gatewayFee: number;
  shopifyFee: number;
  feesGst: number;
  // address
  address: { shopify: Address | null; courier: Address | null };
  fulfillmentCarriers: string[];
  matchStatus: "CONFIRMED" | "PROBABLE" | null;
}

export interface LinkIn {
  shipmentId: string;
  orderId: string;
  status: "CONFIRMED" | "PROBABLE";
}

/** Order status from its shipments (and Shopify). */
export function orderStatus(cancelled: boolean, shipments: ShipmentCost[], hasCustomerReturn: boolean, fulfilledInShopify: boolean): OrderStatus {
  if (cancelled) return "CANCELLED";
  const active = shipments.filter((s) => s.status !== "CANCELLED");
  if (!active.length) return fulfilledInShopify ? "FULFILLED_NO_COURIER" : "NOT_SHIPPED";
  if (active.some((s) => isRtoStatus(s.status))) return "RTO";
  if (hasCustomerReturn) return "RETURNED";
  if (active.some((s) => s.status === "LOST" || s.status === "DAMAGED")) return "LOST";
  if (active.every((s) => s.status === "DELIVERED")) return "DELIVERED";
  return "IN_TRANSIT";
}

const fulfilledInShopify = (s: string | null) => /^(FULFILLED|PARTIALLY_FULFILLED)$/i.test(s ?? "");

/** Build every order: Shopify orders with their linked shipments, plus unlinked shipments as Direct orders. */
export function buildOrders(web: WebOrderIn[], ships: ShipmentIn[], links: LinkIn[], settings: ChargeSettings, drop: Set<string> = new Set()): OrderUnit[] {
  const costs = new Map(ships.filter((s) => !drop.has(s.id)).map((s) => [s.id, { cost: shipmentCost(s, settings), ship: s }]));
  const byOrder = new Map<string, { link: LinkIn; ship: ShipmentIn; cost: ShipmentCost }[]>();
  const linked = new Set<string>();
  for (const l of links) {
    const x = costs.get(l.shipmentId);
    if (!x) continue;
    linked.add(l.shipmentId);
    byOrder.set(l.orderId, [...(byOrder.get(l.orderId) ?? []), { link: l, ...x }]);
  }
  const g = settings.gstPercent / 100;
  const out: OrderUnit[] = [];

  for (const o of web) {
    const sh = (byOrder.get(o.id) ?? []).sort((a, b) => a.cost.day.localeCompare(b.cost.day));
    const shipments = sh.map((x) => x.cost);
    const refundItems = o.refunds.flatMap((r) => r.items.map((i) => ({ ...i, reason: r.note })));
    const anyDelivered = shipments.some((s) => s.status === "DELIVERED");
    const customerReturn = !o.cancelled && (shipments.some((s) => s.reverseFreight > 0) || (anyDelivered && refundItems.some((i) => i.qty > 0)));
    const status = orderStatus(o.cancelled, shipments, customerReturn, fulfilledInShopify(o.fulfillmentStatus));
    const netSales = o.cancelled ? 0 : r2(o.gross - o.discounts);
    const refunded = r2(o.refunds.reduce((n, r) => n + r.amount, 0));
    let returnedItems: OrderUnit["returnedItems"] = [];
    let returnedValue = 0;
    let rtoValueNotReceived = 0;
    if (status === "RTO") {
      // The whole order came back.
      returnedItems = o.items.map((i) => ({ key: i.key, sku: i.sku, title: i.title, qty: i.qty, amount: r2(i.qty * i.unitPrice), reason: sh.find((x) => x.ship.rtoReason)?.ship.rtoReason ?? "RTO" }));
      returnedValue = netSales;
      rtoValueNotReceived = r2(Math.max(0, netSales - refunded));
    } else if (customerReturn) {
      returnedItems = refundItems.map((i) => ({ key: i.key, sku: i.sku, title: i.title, qty: i.qty, amount: i.amount, reason: i.reason }));
      returnedValue = r2(refundItems.reduce((n, i) => n + i.amount, 0));
    }
    const prepaid = o.paymentType === "PREPAID" && !o.cancelled;
    const gatewayFee = prepaid ? r2((o.chargedAtOrder * settings.gatewayFeePercent) / 100 + settings.gatewayFixedFee) : 0;
    const shopifyFee = prepaid ? r2((o.chargedAtOrder * settings.shopifyFeePercent) / 100) : 0;
    // The address the parcel actually went to: the first shipment that wasn't cancelled and has a consignee.
    const first = (sh.find((x) => x.ship.status !== "CANCELLED" && x.ship.consignee.pin) ?? sh.find((x) => x.ship.status !== "CANCELLED") ?? sh[0])?.ship;
    out.push({
      key: o.id,
      channel: "WEBSITE",
      orderNo: o.name,
      day: o.day,
      customer: o.address.name,
      state: o.address.state,
      paymentType: o.paymentType,
      status,
      cancelled: o.cancelled,
      gross: o.cancelled ? 0 : o.gross,
      discounts: o.cancelled ? 0 : o.discounts,
      netSales,
      shipping: o.cancelled ? 0 : o.shipping,
      taxes: o.cancelled ? 0 : o.taxes,
      cancelledValue: o.cancelled ? o.total : 0,
      refunds: o.refunds.map((r) => ({ day: r.day, amount: r.amount })),
      items: o.cancelled ? [] : o.items,
      returnedItems,
      fulfilled: !o.cancelled && (fulfilledInShopify(o.fulfillmentStatus) || shipments.some((s) => s.status !== "CANCELLED")),
      shipments,
      returnKind: status === "RTO" ? "RTO" : customerReturn ? "CUSTOMER" : null,
      returnedValue,
      rtoValueNotReceived,
      gatewayFee,
      shopifyFee,
      feesGst: r2((gatewayFee + shopifyFee) * g),
      address: { shopify: o.address, courier: first ? first.consignee : null },
      fulfillmentCarriers: o.fulfillmentCarriers,
      matchStatus: sh.some((x) => x.link.status === "PROBABLE") ? "PROBABLE" : sh.length ? "CONFIRMED" : null,
    });
  }

  for (const [id, { cost, ship }] of costs) {
    if (linked.has(id) || ship.status === "CANCELLED") continue;
    const value = ship.declaredValue ?? ship.codAmount ?? 0;
    const status = orderStatus(false, [cost], cost.reverseFreight > 0, false);
    const ret = status === "RTO" || status === "RETURNED";
    const prepaid = ship.paymentType === "PREPAID";
    const gatewayFee = prepaid ? r2((value * settings.gatewayFeePercent) / 100 + settings.gatewayFixedFee) : 0;
    out.push({
      key: `s:${id}`,
      channel: "DIRECT",
      orderNo: ship.orderRef ?? ship.awb ?? "—",
      day: ship.day,
      customer: ship.consignee.name,
      state: ship.consignee.state,
      paymentType: ship.paymentType,
      status,
      cancelled: false,
      gross: value,
      discounts: 0,
      netSales: value,
      shipping: 0,
      taxes: 0,
      cancelledValue: 0,
      refunds: [],
      items: ship.items,
      returnedItems: ret ? ship.items.map((i) => ({ key: i.key, sku: i.sku, title: i.title, qty: i.qty, amount: r2(i.qty * i.unitPrice), reason: status === "RTO" ? (ship.rtoReason ?? "RTO") : "Reverse pickup" })) : [],
      fulfilled: true,
      shipments: [cost],
      returnKind: status === "RTO" ? "RTO" : status === "RETURNED" ? "CUSTOMER" : null,
      returnedValue: ret ? value : 0,
      rtoValueNotReceived: status === "RTO" ? value : 0,
      gatewayFee,
      shopifyFee: 0,
      feesGst: r2(gatewayFee * g),
      address: { shopify: null, courier: ship.consignee },
      fulfillmentCarriers: [],
      matchStatus: null,
    });
  }
  return out;
}

export interface Range {
  from: string;
  to: string;
}
const inRange = (day: string, r: Range) => day >= r.from && day <= r.to;

export interface Totals {
  orders: number;
  grossSales: number;
  discounts: number;
  netSales: number;
  shippingCharged: number;
  taxes: number;
  fulfilledOrders: number;
  fulfilledValue: number;
  delivered: number;
  inTransit: number;
  cancelled: number;
  cancelledValue: number;
  refunds: number;
  // forward delivery
  freight: number;
  codCharges: number;
  otherCharges: number;
  forwardGst: number;
  forwardCost: number;
  deliveryCostPct: number | null;
  // returns
  rtoOrders: number;
  customerReturns: number;
  returnedOrders: number;
  returnedUnits: number;
  returnedValue: number;
  rtoCharges: number;
  reverseCharges: number;
  returnCharges: number;
  forwardLostOnRto: number;
  rtoValueNotReceived: number;
  returnPctOrders: number | null;
  returnPctValue: number | null;
  // fees and result
  gatewayFees: number;
  shopifyFees: number;
  feesGst: number;
  fees: number;
  totalCharges: number;
  netRealisation: number;
  roiPct: number | null;
  costPerOrder: number | null;
  costPerDelivered: number | null;
  shipments: number;
  estimatedShipments: number;
  noChargeShipments: number;
}

const pct = (n: number, d: number) => (d ? r2((n / d) * 100) : null);
const div = (n: number, d: number) => (d ? r2(n / d) : null);

/**
 * Totals for a period. Sales, statuses, returns and fees by **order date**; refunds by **refund date**;
 * courier charges by **shipment date** (or by order date when costsByOrderDate).
 */
export function totals(units: OrderUnit[], range: Range, costsByOrderDate = false): Totals {
  const ordered = units.filter((u) => inRange(u.day, range));
  const live = ordered.filter((u) => !u.cancelled);
  const sum = <T>(xs: T[], f: (x: T) => number) => r2(xs.reduce((n, x) => n + f(x), 0));
  const ships = costsByOrderDate ? ordered.flatMap((u) => u.shipments) : units.flatMap((u) => u.shipments.filter((s) => inRange(s.day, range)));
  const activeShips = ships.filter((s) => s.status !== "CANCELLED");
  const netSales = sum(live, (u) => u.netSales);
  const forwardCost = sum(activeShips, (s) => s.forwardCost);
  const returnCharges = sum(activeShips, (s) => s.returnCost);
  const refunds = sum(units.flatMap((u) => u.refunds.filter((r) => inRange(r.day, range))), (r) => r.amount);
  const fees = sum(live, (u) => u.gatewayFee + u.shopifyFee + u.feesGst);
  const rtoValueNotReceived = sum(live, (u) => u.rtoValueNotReceived);
  const totalCharges = r2(forwardCost + returnCharges + fees);
  const netRealisation = r2(netSales - refunds - rtoValueNotReceived - forwardCost - returnCharges - fees);
  const delivered = live.filter((u) => u.status === "DELIVERED").length;
  const returned = live.filter((u) => u.returnKind);
  return {
    orders: live.length,
    grossSales: sum(live, (u) => u.gross),
    discounts: sum(live, (u) => u.discounts),
    netSales,
    shippingCharged: sum(live, (u) => u.shipping),
    taxes: sum(live, (u) => u.taxes),
    fulfilledOrders: live.filter((u) => u.fulfilled).length,
    fulfilledValue: sum(live.filter((u) => u.fulfilled), (u) => u.netSales),
    delivered,
    inTransit: live.filter((u) => u.status === "IN_TRANSIT").length,
    cancelled: ordered.filter((u) => u.cancelled).length,
    cancelledValue: sum(ordered, (u) => u.cancelledValue),
    refunds,
    freight: sum(activeShips, (s) => s.freight),
    codCharges: sum(activeShips, (s) => s.codCharge),
    otherCharges: sum(activeShips, (s) => s.other),
    forwardGst: sum(activeShips, (s) => s.forwardGst),
    forwardCost,
    deliveryCostPct: pct(forwardCost, netSales),
    rtoOrders: returned.filter((u) => u.returnKind === "RTO").length,
    customerReturns: returned.filter((u) => u.returnKind === "CUSTOMER").length,
    returnedOrders: returned.length,
    returnedUnits: returned.reduce((n, u) => n + u.returnedItems.reduce((m, i) => m + i.qty, 0), 0),
    returnedValue: sum(returned, (u) => u.returnedValue),
    rtoCharges: sum(activeShips, (s) => s.rtoFreight + s.rtoGst),
    reverseCharges: sum(activeShips, (s) => s.reverseFreight + s.reverseGst),
    returnCharges,
    forwardLostOnRto: sum(activeShips, (s) => s.forwardLostOnRto),
    rtoValueNotReceived,
    returnPctOrders: pct(returned.length, live.length),
    returnPctValue: pct(sum(returned, (u) => u.returnedValue), netSales),
    gatewayFees: sum(live, (u) => u.gatewayFee),
    shopifyFees: sum(live, (u) => u.shopifyFee),
    feesGst: sum(live, (u) => u.feesGst),
    fees,
    totalCharges,
    netRealisation,
    roiPct: pct(netRealisation - totalCharges, totalCharges),
    costPerOrder: div(forwardCost, live.length),
    costPerDelivered: div(forwardCost, delivered),
    shipments: activeShips.length,
    estimatedShipments: activeShips.filter((s) => s.estimated).length,
    noChargeShipments: activeShips.filter((s) => s.basis === "NONE").length,
  };
}

export interface ProductRow {
  key: string;
  sku: string | null;
  title: string;
  unmapped: boolean;
  unitsSold: number;
  unitsFulfilled: number;
  unitsDelivered: number;
  unitsReturned: number;
  grossValue: number;
  netValue: number;
  returnedValue: number;
  returnPct: number | null;
  mainReason: string | null;
}

/** Product-wise sales and returns (orders by order date). Net value = gross − its share of discounts − returned value. */
export function productTable(units: OrderUnit[], range: Range): ProductRow[] {
  const rows = new Map<string, ProductRow & { reasons: Map<string, number> }>();
  const get = (key: string, sku: string | null, title: string, unmapped = false) => {
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { key, sku, title, unmapped, unitsSold: 0, unitsFulfilled: 0, unitsDelivered: 0, unitsReturned: 0, grossValue: 0, netValue: 0, returnedValue: 0, returnPct: null, mainReason: null, reasons: new Map() }));
    return r;
  };
  for (const u of units) {
    if (u.cancelled || !inRange(u.day, range)) continue;
    const itemsGross = u.items.reduce((n, i) => n + i.qty * i.unitPrice, 0);
    const delivered = u.status === "DELIVERED" || u.status === "RETURNED";
    for (const i of u.items) {
      const r = get(i.key, i.sku, i.title, i.unmapped);
      const gross = i.qty * i.unitPrice;
      r.unitsSold += i.qty;
      r.unitsFulfilled += i.fulfilledQty ?? (u.fulfilled ? i.qty : 0);
      if (delivered) r.unitsDelivered += i.qty;
      r.grossValue = r2(r.grossValue + gross);
      r.netValue = r2(r.netValue + gross - (itemsGross ? (u.discounts * gross) / itemsGross : 0));
    }
    for (const i of u.returnedItems) {
      const r = get(i.key, i.sku, i.title);
      r.unitsReturned += i.qty;
      r.returnedValue = r2(r.returnedValue + i.amount);
      r.netValue = r2(r.netValue - i.amount);
      const reason = i.reason ?? "Not recorded";
      r.reasons.set(reason, (r.reasons.get(reason) ?? 0) + i.qty);
    }
  }
  return [...rows.values()]
    .map(({ reasons, ...r }) => ({ ...r, returnPct: pct(r.unitsReturned, r.unitsSold), mainReason: [...reasons].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null }))
    .sort((a, b) => b.grossValue - a.grossValue);
}

export interface CourierRow {
  carrier: string;
  shipments: number;
  delivered: number;
  rto: number;
  deliveredPct: number | null;
  rtoPct: number | null;
  forwardCost: number;
  costPerShipment: number | null;
  costPerKg: number | null;
  rtoCharges: number;
  reverseCharges: number;
  customerReturns: number;
  forwardLostOnRto: number;
  estimated: number;
}

/** Courier-wise delivery and returns (shipments by shipment date). */
export function courierTable(units: OrderUnit[], range: Range): CourierRow[] {
  const rows = new Map<string, CourierRow & { kg: number }>();
  for (const u of units)
    for (const s of u.shipments) {
      if (s.status === "CANCELLED" || !inRange(s.day, range)) continue;
      let r = rows.get(s.carrier);
      if (!r) rows.set(s.carrier, (r = { carrier: s.carrier, shipments: 0, delivered: 0, rto: 0, deliveredPct: null, rtoPct: null, forwardCost: 0, costPerShipment: null, costPerKg: null, rtoCharges: 0, reverseCharges: 0, customerReturns: 0, forwardLostOnRto: 0, estimated: 0, kg: 0 }));
      r.shipments++;
      if (s.status === "DELIVERED") r.delivered++;
      if (isRtoStatus(s.status)) r.rto++;
      if (s.reverseFreight > 0) r.customerReturns++;
      if (s.estimated) r.estimated++;
      r.forwardCost = r2(r.forwardCost + s.forwardCost);
      r.rtoCharges = r2(r.rtoCharges + s.rtoFreight + s.rtoGst);
      r.reverseCharges = r2(r.reverseCharges + s.reverseFreight + s.reverseGst);
      r.forwardLostOnRto = r2(r.forwardLostOnRto + s.forwardLostOnRto);
      r.kg += s.weightKg;
    }
  return [...rows.values()]
    .map(({ kg, ...r }) => ({ ...r, deliveredPct: pct(r.delivered, r.shipments), rtoPct: pct(r.rto, r.delivered + r.rto), costPerShipment: div(r.forwardCost, r.shipments), costPerKg: div(r.forwardCost, kg) }))
    .sort((a, b) => b.shipments - a.shipments);
}

/** Orders shown on the page / in exports: ordered in the period, or with courier charges in it. */
export function ordersInView(units: OrderUnit[], range: Range, costsByOrderDate = false): OrderUnit[] {
  return units.filter((u) => inRange(u.day, range) || (!costsByOrderDate && u.shipments.some((s) => inRange(s.day, range))) || u.refunds.some((r) => inRange(r.day, range)));
}

/** Per-order money in the period (the order table and its export add up to the cards). */
export function orderMoney(u: OrderUnit, range: Range, costsByOrderDate = false) {
  const ordered = inRange(u.day, range) && !u.cancelled;
  const ships = (costsByOrderDate ? (inRange(u.day, range) ? u.shipments : []) : u.shipments.filter((s) => inRange(s.day, range))).filter((s) => s.status !== "CANCELLED");
  const sum = <T>(xs: T[], f: (x: T) => number) => r2(xs.reduce((n, x) => n + f(x), 0));
  const forwardCost = sum(ships, (s) => s.forwardCost);
  const returnCost = sum(ships, (s) => s.returnCost);
  const fees = ordered ? r2(u.gatewayFee + u.shopifyFee + u.feesGst) : 0;
  const netSales = ordered ? u.netSales : 0;
  const refunds = sum(u.refunds.filter((r) => inRange(r.day, range)), (r) => r.amount);
  const notReceived = ordered ? u.rtoValueNotReceived : 0;
  const charges = r2(forwardCost + returnCost + fees);
  const net = r2(netSales - refunds - notReceived - charges);
  return {
    gross: ordered ? u.gross : 0,
    discounts: ordered ? u.discounts : 0,
    netSales,
    shipping: ordered ? u.shipping : 0,
    refunds,
    notReceived,
    freight: sum(ships, (s) => s.freight),
    codCharge: sum(ships, (s) => s.codCharge),
    other: sum(ships, (s) => s.other),
    forwardGst: sum(ships, (s) => s.forwardGst),
    forwardCost,
    rtoCharges: sum(ships, (s) => s.rtoFreight + s.rtoGst),
    reverseCharges: sum(ships, (s) => s.reverseFreight + s.reverseGst),
    returnCost,
    fees,
    charges,
    net,
    roi: pct(net - charges, charges),
    estimated: ships.some((s) => s.estimated),
    noCharges: ships.length > 0 && ships.every((s) => s.basis === "NONE"),
  };
}

/** % change from the previous period (null when there is nothing to compare with). */
export function change(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return r2(((current - previous) / Math.abs(previous)) * 100);
}

/** The period of the same length just before [from, to] (yyyy-mm-dd, inclusive). */
export function previousPeriod(from: string, to: string): Range {
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T00:00:00Z`);
  const len = Math.round((t - f) / 86_400_000) + 1;
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(f - len * 86_400_000), to: iso(f - 86_400_000) };
}

export type Grain = "day" | "week" | "month";
export function periodKey(day: string, grain: Grain): string {
  if (grain === "month") return `${day.slice(0, 7)}-01`;
  if (grain === "day") return day;
  const d = new Date(`${day}T00:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}
export function periodLabel(key: string, grain: Grain): string {
  const d = new Date(`${key}T00:00:00Z`);
  if (grain === "month") return d.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
  const label = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return grain === "week" ? `Week of ${label}` : label;
}
export const grainFor = (days: number): Grain => (days <= 31 ? "day" : days <= 120 ? "week" : "month");

/** Every day of [from, to] grouped by grain → the period keys in order. */
export function periodKeys(range: Range, grain: Grain): string[] {
  const keys = new Set<string>();
  for (let t = Date.parse(`${range.from}T00:00:00Z`); t <= Date.parse(`${range.to}T00:00:00Z`); t += 86_400_000) keys.add(periodKey(new Date(t).toISOString().slice(0, 10), grain));
  return [...keys];
}

/** Last day of a period key at a grain, clipped to the range. */
export function periodRange(key: string, grain: Grain, clip: Range): Range {
  const start = Date.parse(`${key}T00:00:00Z`);
  let end: number;
  if (grain === "day") end = start;
  else if (grain === "week") end = start + 6 * 86_400_000;
  else {
    const d = new Date(start);
    end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);
  }
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(start) < clip.from ? clip.from : iso(start), to: iso(end) > clip.to ? clip.to : iso(end) };
}

export const STATUS_LABEL: Record<OrderStatus, string> = { DELIVERED: "Delivered", IN_TRANSIT: "In transit", RTO: "RTO", RETURNED: "Customer return", LOST: "Lost / damaged", CANCELLED: "Cancelled", FULFILLED_NO_COURIER: "Fulfilled (no courier data)", NOT_SHIPPED: "Not shipped" };

/** How each number is calculated, and where it comes from (shown on hover / focus). */
export const FORMULAS = {
  orders: "Orders placed in the period, except cancelled and test orders. Source: Shopify (website) + courier shipments without a Shopify order (direct / phone).",
  grossSales: "Σ original unit price × quantity ordered. Source: Shopify line items (website); declared / invoice value (direct).",
  discounts: "All discounts on the orders, as ordered. Source: Shopify.",
  netSales: "Gross sales − discounts (shipping and taxes not included).",
  fulfilled: "Orders fulfilled in Shopify or handed to a courier; value = their net sales.",
  delivered: "Orders whose courier shipments are all delivered. Source: courier tracking.",
  inTransit: "Orders with a courier shipment still on its way. Source: courier tracking.",
  cancelled: "Cancelled Shopify orders (left out of every other number). Source: Shopify.",
  refunds: "Refunds dated in the period (negative on the refund date). Source: Shopify refunds.",
  freight: "Forward freight of shipments dated in the period (excl. GST). Source: courier billing file, else booking quote, else estimate.",
  codCharges: "COD handling charges (excl. GST). Source: courier billing file, else quote / estimate.",
  otherCharges: "Weight-difference, fuel, NDR re-attempt and other forward charges (excl. GST). Source: courier billing file.",
  forwardGst: "GST on forward courier charges: billed GST lines, else taken out of GST-inclusive rates (Delhivery, Ekart), else added at the rate in Settings.",
  forwardCost: "Forward freight + COD charges + other charges + GST on them. Returns are not included (see Returns).",
  deliveryCostPct: "Total forward delivery cost ÷ net sales × 100.",
  returnedOrders: "RTO orders + customer returns (delivered, then reverse pickup or Shopify refund of items).",
  returnedUnits: "Units in RTO orders + units refunded on customer returns.",
  returnedValue: "RTO: the order's net sales (website) or declared value (direct). Customer returns: refunded line items (Shopify).",
  rtoCharges: "RTO freight + GST. Courier billing file; if missing, assumed = forward freight (Estimated).",
  reverseCharges: "Reverse pickup freight + GST. Source: courier billing file.",
  returnCharges: "RTO charges + reverse pickup charges.",
  forwardLostOnRto: "Forward freight + GST already spent on orders that came back (RTO). Included in forward delivery cost.",
  returnPctOrders: "Returned orders ÷ orders × 100.",
  returnPctValue: "Returned product value ÷ net sales × 100.",
  fees: "Payment gateway fee (% + fixed) and Shopify fee (%) on prepaid orders, + GST on them (Settings → Analytics).",
  netRealisation: "Net sales − refunds − RTO value not received − forward delivery cost − return charges − gateway / Shopify fees.",
  roiPct: "(Net realisation − total charges) ÷ total charges × 100, where total charges = forward delivery cost + return charges + fees.",
  costPerOrder: "Forward delivery cost ÷ orders.",
  costPerDelivered: "Forward delivery cost ÷ delivered orders.",
  addressIssues: "Website orders whose Shopify and courier addresses differ (Mismatch) or can't be compared (Missing data), plus direct orders with address problems.",
  shippingCharged: "Shipping charged to customers on the orders. Source: Shopify (not part of net sales).",
} as const;
