/**
 * Courier shipment → Shopify order matching (pure: unit-tested). See ANALYTICS_AUDIT.md §2.
 *
 * For each shipment, in this order:
 *  1. AWB: its tracking number is on one of the order's Shopify fulfillments.
 *  2. ORDER_NO: its order reference is the Shopify order number ("#1614", "1614", Shipway's
 *     "1614_538") or the Shopify order ID.
 *  3. PROBABLE: same phone (last 10 digits) + same PIN + shipped within 7 days of the order + value
 *     (COD amount, else declared value) within ±₹5 of the order total, and only one such order.
 *     Probable matches wait for a person to confirm or reject them.
 * Matched → Website order (one order may have several shipments: split shipments). No match →
 * Direct / Phone order. Links a person decided (manual) are never changed here.
 */
import { orderNumberFromReference } from "@/server/shopify/orders";

export interface MatchShipment {
  id: string;
  awb: string | null;
  orderNo: string | null;
  phone: string | null;
  pin: string | null;
  /** Shipment date (ISO). */
  shippedAt: string;
  value: number | null;
  cancelled: boolean;
  source: string;
  createdAt: string;
}

export interface MatchOrder {
  id: string;
  orderNumber: number | null;
  shopifyId: number;
  awbs: string[];
  phone: string | null;
  pin: string | null;
  orderedAt: string;
  total: number;
  test: boolean;
}

export type LinkMethod = "AWB" | "ORDER_NO" | "PROBABLE" | "MANUAL";
export type LinkStatus = "CONFIRMED" | "PROBABLE" | "REJECTED";

export interface Link {
  shipmentId: string;
  orderId: string | null;
  method: LinkMethod;
  status: LinkStatus;
  manual: boolean;
}

export const PROBABLE_DAYS = 7;
export const PROBABLE_VALUE_TOLERANCE = 5;

export const normAwb = (awb: string | null | undefined) => (awb ? awb.replace(/\s+/g, "").toUpperCase() : "");
export const last10 = (phone: string | null | undefined) => {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : null;
};
const normPin = (pin: string | null | undefined) => {
  const p = (pin ?? "").replace(/\s+/g, "");
  return /^[1-9]\d{5}$/.test(p) ? p : null;
};

/**
 * The links every non-manual shipment should have now. Manual links are returned unchanged.
 * Shipments that match nothing get no link (Direct / Phone).
 */
export function matchShipments(ships: MatchShipment[], orders: MatchOrder[], existing: Link[]): Link[] {
  const usable = orders.filter((o) => !o.test);
  const byAwb = new Map<string, MatchOrder>();
  for (const o of usable) for (const a of o.awbs) if (!byAwb.has(normAwb(a))) byAwb.set(normAwb(a), o);
  const byNumber = new Map<number, MatchOrder>();
  for (const o of usable) if (o.orderNumber !== null) byNumber.set(o.orderNumber, o);
  const byShopifyId = new Map(usable.map((o) => [String(o.shopifyId), o]));
  const manual = new Map(existing.filter((l) => l.manual).map((l) => [l.shipmentId, l]));

  const out: Link[] = [...manual.values()];
  for (const s of ships) {
    if (manual.has(s.id)) continue;
    const awbHit = s.awb ? byAwb.get(normAwb(s.awb)) : undefined;
    if (awbHit) {
      out.push({ shipmentId: s.id, orderId: awbHit.id, method: "AWB", status: "CONFIRMED", manual: false });
      continue;
    }
    const ref = (s.orderNo ?? "").trim();
    const num = orderNumberFromReference(ref);
    const refHit = (num !== null ? byNumber.get(num) : undefined) ?? (/^\d{10,}$/.test(ref) ? byShopifyId.get(ref) : undefined);
    if (refHit) {
      out.push({ shipmentId: s.id, orderId: refHit.id, method: "ORDER_NO", status: "CONFIRMED", manual: false });
      continue;
    }
    const probable = probableOrders(s, usable);
    if (probable.length === 1) out.push({ shipmentId: s.id, orderId: probable[0]!.id, method: "PROBABLE", status: "PROBABLE", manual: false });
  }
  return out;
}

/** Orders a shipment probably belongs to (rule 3). */
export function probableOrders(s: MatchShipment, orders: MatchOrder[]): MatchOrder[] {
  const phone = last10(s.phone);
  const pin = normPin(s.pin);
  if (!phone || !pin || s.value === null) return [];
  const at = Date.parse(s.shippedAt);
  return orders.filter(
    (o) =>
      last10(o.phone) === phone &&
      normPin(o.pin) === pin &&
      Math.abs(at - Date.parse(o.orderedAt)) <= PROBABLE_DAYS * 86_400_000 &&
      Math.abs(s.value! - o.total) <= PROBABLE_VALUE_TOLERANCE,
  );
}

export interface Duplicate {
  kind: "SAME_AWB" | "BOOKED_TWICE";
  key: string;
  shipmentIds: string[];
  /** The shipment counted; the others are left out of the analytics. */
  keep: string;
  detail: string;
}

/**
 * Duplicates: the same AWB on two shipments (e.g. imported from two sources), and orders whose active
 * shipments add up to more than the order (booked twice; split shipments add up to the order).
 */
export function findDuplicates(ships: MatchShipment[], links: Link[], orders: MatchOrder[]): Duplicate[] {
  const out: Duplicate[] = [];
  const active = ships.filter((s) => !s.cancelled);
  const byAwb = new Map<string, MatchShipment[]>();
  for (const s of active) if (s.awb) byAwb.set(normAwb(s.awb), [...(byAwb.get(normAwb(s.awb)) ?? []), s]);
  // Prefer the shipment from the courier's own data over one found on a Shopify fulfillment; then the oldest.
  const rank = (s: MatchShipment) => (s.source === "fulfillment" ? 1 : 0);
  for (const [awb, list] of byAwb) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt));
    out.push({ kind: "SAME_AWB", key: awb, shipmentIds: sorted.map((s) => s.id), keep: sorted[0]!.id, detail: `AWB ${awb} is on ${list.length} shipments` });
  }
  const sameAwbDropped = new Set(out.flatMap((d) => d.shipmentIds.filter((id) => id !== d.keep)));
  const shipById = new Map(active.map((s) => [s.id, s]));
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const byOrder = new Map<string, MatchShipment[]>();
  for (const l of links) {
    if (l.status !== "CONFIRMED" || !l.orderId) continue;
    const s = shipById.get(l.shipmentId);
    if (s && !sameAwbDropped.has(s.id)) byOrder.set(l.orderId, [...(byOrder.get(l.orderId) ?? []), s]);
  }
  for (const [orderId, list] of byOrder) {
    const o = orderById.get(orderId);
    if (!o || list.length < 2) continue;
    const sum = list.reduce((n, s) => n + (s.value ?? 0), 0);
    if (sum > o.total + PROBABLE_VALUE_TOLERANCE && list.every((s) => s.value !== null && Math.abs(s.value - o.total) <= PROBABLE_VALUE_TOLERANCE)) {
      // Every shipment carries the whole order: booked more than once. Delivery costs of each are real
      // money and stay counted; the order's sales are counted once (they come from Shopify).
      const sorted = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      out.push({ kind: "BOOKED_TWICE", key: orderId, shipmentIds: sorted.map((s) => s.id), keep: sorted[0]!.id, detail: `${list.length} shipments each carry the full order value ₹${o.total}` });
    }
  }
  return out;
}
