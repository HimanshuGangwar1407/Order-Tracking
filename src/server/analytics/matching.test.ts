import { describe, expect, it } from "vitest";
import { findDuplicates, matchShipments, type Link, type MatchOrder, type MatchShipment } from "./matching";

const order = (id: string, over: Partial<MatchOrder> = {}): MatchOrder => ({ id, orderNumber: Number(id.replace(/\D/g, "")) || null, shopifyId: 7000000000000 + (Number(id.replace(/\D/g, "")) || 0), awbs: [], phone: "9876543210", pin: "560001", orderedAt: "2026-11-20T10:00:00Z", total: 1000, test: false, ...over });
const ship = (id: string, over: Partial<MatchShipment> = {}): MatchShipment => ({ id, awb: `AWB-${id}`, orderNo: null, phone: null, pin: null, shippedAt: "2026-11-21T10:00:00Z", value: null, cancelled: false, source: "shipway", createdAt: "2026-11-21T10:00:00Z", ...over });

describe("matching courier shipments to Shopify orders", () => {
  it("1. AWB on a Shopify fulfillment wins (spaces / case ignored)", () => {
    const links = matchShipments([ship("s1", { awb: "5980 7310004163", orderNo: "#9999" })], [order("o1570", { awbs: ["59807310004163"] }), order("o9999")], []);
    expect(links).toEqual([{ shipmentId: "s1", orderId: "o1570", method: "AWB", status: "CONFIRMED", manual: false }]);
  });

  it("2. order reference: #, bare number, Shipway's _n suffix, Shopify order ID", () => {
    const orders = [order("o1614"), order("o1688"), order("o42", { shopifyId: 7178294853710 })];
    const links = matchShipments([ship("a", { orderNo: "#1614" }), ship("b", { orderNo: "1614" }), ship("c", { orderNo: "1688_538" }), ship("d", { orderNo: "7178294853710" }), ship("e", { orderNo: "INV-77" })], orders, []);
    expect(links.map((l) => [l.shipmentId, l.orderId, l.method])).toEqual([
      ["a", "o1614", "ORDER_NO"],
      ["b", "o1614", "ORDER_NO"], // split shipment: two shipments, one order
      ["c", "o1688", "ORDER_NO"],
      ["d", "o42", "ORDER_NO"],
    ]);
  });

  it("3. probable: phone + PIN + within 7 days + value within ±₹5, only when exactly one order fits", () => {
    const orders = [order("o1", { phone: "+91 98765 43210", total: 1499 }), order("o2", { phone: "9123456789" })];
    const fits = ship("p", { phone: "09876543210", pin: "560001", value: 1502, shippedAt: "2026-11-26T10:00:00Z" });
    expect(matchShipments([fits], orders, [])).toEqual([{ shipmentId: "p", orderId: "o1", method: "PROBABLE", status: "PROBABLE", manual: false }]);
    expect(matchShipments([{ ...fits, value: 1510 }], orders, [])).toEqual([]); // ₹11 off
    expect(matchShipments([{ ...fits, shippedAt: "2026-11-28T10:01:00Z" }], orders, [])).toEqual([]); // > 7 days
    expect(matchShipments([{ ...fits, pin: "560002" }], orders, [])).toEqual([]);
    // Two orders fit → not probable (needs a person).
    expect(matchShipments([fits], [...orders, order("o3", { phone: "9876543210", total: 1500 })], [])).toEqual([]);
  });

  it("no match → no link (Direct / Phone); test orders are never matched", () => {
    expect(matchShipments([ship("x", { orderNo: "PHONE-1" })], [order("o1")], [])).toEqual([]);
    expect(matchShipments([ship("y", { orderNo: "#5" })], [order("o5", { test: true })], [])).toEqual([]);
  });

  it("manual decisions are kept as they are, even when a rule would say otherwise", () => {
    const manual: Link[] = [
      { shipmentId: "m1", orderId: null, method: "MANUAL", status: "REJECTED", manual: true },
      { shipmentId: "m2", orderId: "o7", method: "MANUAL", status: "CONFIRMED", manual: true },
    ];
    const links = matchShipments([ship("m1", { orderNo: "#1614" }), ship("m2", { orderNo: "#1614" })], [order("o1614"), order("o7")], manual);
    expect(links).toEqual(manual);
  });

  it("duplicates: same AWB twice (the courier's own copy is kept), and an order booked twice", () => {
    const ships = [ship("a", { awb: "X1", source: "fulfillment", createdAt: "2026-11-20T00:00:00Z" }), ship("b", { awb: "x 1", source: "shipway", createdAt: "2026-11-22T00:00:00Z" }), ship("c", { value: 1000 }), ship("d", { value: 1000 }), ship("e", { value: 400 }), ship("f", { value: 600 })];
    const links: Link[] = [
      { shipmentId: "c", orderId: "o1", method: "ORDER_NO", status: "CONFIRMED", manual: false },
      { shipmentId: "d", orderId: "o1", method: "ORDER_NO", status: "CONFIRMED", manual: false },
      { shipmentId: "e", orderId: "o2", method: "ORDER_NO", status: "CONFIRMED", manual: false },
      { shipmentId: "f", orderId: "o2", method: "ORDER_NO", status: "CONFIRMED", manual: false },
    ];
    const d = findDuplicates(ships, links, [order("o1"), order("o2")]);
    expect(d).toEqual([
      { kind: "SAME_AWB", key: "X1", shipmentIds: ["b", "a"], keep: "b", detail: "AWB X1 is on 2 shipments" },
      { kind: "BOOKED_TWICE", key: "o1", shipmentIds: ["c", "d"], keep: "c", detail: "2 shipments each carry the full order value ₹1000" },
    ]); // o2 = a split shipment (400 + 600 = the order): not a duplicate
  });
});
