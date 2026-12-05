import { describe, expect, it } from "vitest";
import { applyFilters } from "./filters";
import { buildOrders, courierTable, orderMoney, productTable, shipmentCost, totals, type ChargeSettings, type ShipmentIn, type WebOrderIn } from "./model";

// Gateway 2 % + ₹3, Shopify 0.5 %, GST on charges 18 %. Every expected number was worked out by hand.
const S: ChargeSettings = { gatewayFeePercent: 2, gatewayFixedFee: 3, shopifyFeePercent: 0.5, gstPercent: 18, alertPercent: 15 };
const addr = { name: "A", phone: "9876543210", line: "12 MG Road", city: "Bengaluru", state: "Karnataka", pin: "560001" };

function web(id: string, day: string, over: Partial<WebOrderIn> = {}): WebOrderIn {
  return { id, name: `#${id}`, day, cancelled: false, financialStatus: "PENDING", fulfillmentStatus: "FULFILLED", paymentType: "COD", gross: 0, discounts: 0, shipping: 0, taxes: 0, total: 0, chargedAtOrder: 0, address: addr, items: [], refunds: [], fulfillmentCarriers: [], ...over };
}
function ship(id: string, day: string, status: string, charges: Partial<ShipmentIn["charges"]>, over: Partial<ShipmentIn> = {}): ShipmentIn {
  return { id, awb: `AWB${id}`, orderRef: null, carrier: "Delhivery", courierId: null, day, status, weightKg: 1, paymentType: "COD", declaredValue: null, codAmount: null, consignee: addr, items: [], rtoReason: null, charges: { freight: 0, cod: 0, rto: 0, reverse: 0, weightDiscrepancy: 0, fuel: 0, other: 0, gst: 0, basis: "ESTIMATED", includeGst: false, ...charges }, ...over };
}
const item = (key: string, qty: number, unitPrice: number) => ({ key, sku: key, title: key, qty, unitPrice, fulfilledQty: qty });

// Website orders
const W1 = web("W1", "2026-11-10", { gross: 1000, shipping: 49, total: 1049, chargedAtOrder: 1049, items: [item("A", 2, 500)] }); // COD, delivered
const W2 = web("W2", "2026-11-11", { paymentType: "PREPAID", gross: 2000, discounts: 200, total: 1800, chargedAtOrder: 1800, items: [item("B", 1, 2000)] }); // prepaid, ₹200 off
const W3 = web("W3", "2026-11-13", { gross: 800, total: 800, chargedAtOrder: 800, items: [item("C", 1, 800)] }); // COD, RTO
const W4 = web("W4", "2026-11-15", { paymentType: "PREPAID", gross: 1500, total: 1500, chargedAtOrder: 1500, items: [item("A", 3, 500)], refunds: [{ day: "2026-12-02", amount: 500, note: "Damaged", items: [{ key: "A", sku: "A", title: "A", qty: 1, amount: 500 }] }] }); // return, refunded in December
const W5 = web("W5", "2026-11-17", { cancelled: true, gross: 700, total: 700, chargedAtOrder: 700, items: [item("A", 1, 700)], fulfillmentStatus: "UNFULFILLED" }); // cancelled
const W6 = web("W6", "2026-11-18", { gross: 1200, total: 1200, chargedAtOrder: 1200, items: [item("B", 1, 600), item("C", 1, 600)] }); // split in two shipments
const ships = [
  ship("s1", "2026-11-11", "DELIVERED", { freight: 80, cod: 30 }),
  ship("s2", "2026-11-12", "DELIVERED", { freight: 118, includeGst: true }, { carrier: "Ekart" }), // Delhivery/Ekart rate incl. GST
  ship("s3", "2026-11-14", "RTO_DELIVERED", { freight: 70, cod: 25 }), // no RTO charge: assumed = forward freight
  ship("s4", "2026-11-16", "DELIVERED", { freight: 90, reverse: 120, gst: 37.8, basis: "ACTUAL" }), // billed, with a GST line
  ship("s6a", "2026-11-19", "DELIVERED", { freight: 60, cod: 20 }),
  ship("s6b", "2026-11-20", "DELIVERED", { freight: 60, cod: 20 }),
  // Phone orders (no Shopify order)
  ship("d1", "2026-11-21", "DELIVERED", { freight: 70, cod: 25 }, { orderRef: "PH-1", declaredValue: 900, codAmount: 900, items: [{ key: "d:dutchcal gold 1ltr", sku: null, title: "Dutchcal gold 1ltr", qty: 2, unitPrice: 450, fulfilledQty: 2, unmapped: true }] }),
  ship("d2", "2026-11-22", "RTO_INITIATED", { freight: 50, rto: 50 }, { orderRef: "PH-2", paymentType: "PREPAID", declaredValue: 600 }),
];
const links = [
  { shipmentId: "s1", orderId: "W1", status: "CONFIRMED" as const },
  { shipmentId: "s2", orderId: "W2", status: "CONFIRMED" as const },
  { shipmentId: "s3", orderId: "W3", status: "CONFIRMED" as const },
  { shipmentId: "s4", orderId: "W4", status: "CONFIRMED" as const },
  { shipmentId: "s6a", orderId: "W6", status: "CONFIRMED" as const },
  { shipmentId: "s6b", orderId: "W6", status: "CONFIRMED" as const },
];
const units = buildOrders([W1, W2, W3, W4, W5, W6], ships, links, S);
const NOV = { from: "2026-11-01", to: "2026-11-30" };
const u = (key: string) => units.find((x) => x.key === key)!;

describe("analytics model: orders checked by hand", () => {
  it("every order belongs to one channel; a split shipment is one order; unlinked shipments are phone orders", () => {
    expect(units.map((x) => [x.key, x.channel, x.status])).toEqual([
      ["W1", "WEBSITE", "DELIVERED"],
      ["W2", "WEBSITE", "DELIVERED"],
      ["W3", "WEBSITE", "RTO"],
      ["W4", "WEBSITE", "RETURNED"],
      ["W5", "WEBSITE", "CANCELLED"],
      ["W6", "WEBSITE", "DELIVERED"],
      ["s:d1", "DIRECT", "DELIVERED"],
      ["s:d2", "DIRECT", "RTO"],
    ]);
    expect(u("W6").shipments.map((s) => s.id)).toEqual(["s6a", "s6b"]);
    // A cancelled first booking (no consignee) doesn't hide the address of the re-shipped parcel.
    const re = buildOrders([web("R", "2026-11-10")], [ship("c1", "2026-11-10", "CANCELLED", {}, { consignee: { name: null, phone: null, line: null, city: null, state: null, pin: null } }), ship("c2", "2026-11-11", "DELIVERED", {}, { consignee: { ...addr, pin: "560002" } })], [{ shipmentId: "c1", orderId: "R", status: "CONFIRMED" }, { shipmentId: "c2", orderId: "R", status: "CONFIRMED" }], S);
    expect(re[0]!.address.courier?.pin).toBe("560002");
  });

  it("charges per shipment: GST added, taken out of inclusive rates, or shared from billed GST lines; returns kept apart", () => {
    expect(shipmentCost(ships[0]!, S)).toMatchObject({ freight: 80, codCharge: 30, forwardGst: 19.8, forwardCost: 129.8, returnCost: 0 });
    expect(shipmentCost(ships[1]!, S)).toMatchObject({ freight: 100, forwardGst: 18, forwardCost: 118 });
    // RTO: forward 70 + 25 + 17.10 GST; RTO freight assumed 70 + 12.60 GST; forward freight lost 70 + 12.60.
    expect(shipmentCost(ships[2]!, S)).toMatchObject({ forwardCost: 112.1, rtoFreight: 70, rtoGst: 12.6, returnCost: 82.6, forwardLostOnRto: 82.6, rtoAssumed: true, estimated: true });
    // Billed GST 37.80 on 90 + 120: 16.20 on freight, 21.60 on the reverse pickup.
    expect(shipmentCost(ships[3]!, S)).toMatchObject({ forwardGst: 16.2, forwardCost: 106.2, reverseFreight: 120, reverseGst: 21.6, returnCost: 141.6, estimated: false });
  });

  it("November totals: sales once per order, cancelled left out, refunds on their own date", () => {
    const t = totals(units, NOV);
    expect(t).toMatchObject({
      orders: 7,
      grossSales: 8000, // 1000 + 2000 + 800 + 1500 + 1200 + 900 + 600
      discounts: 200,
      netSales: 7800,
      cancelled: 1,
      cancelledValue: 700,
      refunds: 0, // W4's refund is dated 2 Dec
      freight: 580,
      codCharges: 120,
      forwardGst: 126,
      forwardCost: 826, // 129.80 + 118 + 112.10 + 106.20 + 94.40 × 2 + 112.10 + 59
      rtoCharges: 141.6, // 82.60 + 59
      reverseCharges: 141.6,
      returnCharges: 283.2,
      forwardLostOnRto: 141.6,
      fees: 122.13, // W2 56.64 + W4 47.79 + D2 17.70
      rtoValueNotReceived: 1400, // 800 + 600
      netRealisation: 5168.67, // 7800 − 0 − 1400 − 826 − 283.20 − 122.13
      delivered: 4,
      rtoOrders: 2,
      customerReturns: 1,
      returnedOrders: 3,
      returnedUnits: 2, // W3 1 + W4 1 (D2 lists no products)
      returnedValue: 1900, // 800 + 500 + 600
      fulfilledOrders: 7,
      fulfilledValue: 7800,
      costPerOrder: 118,
      costPerDelivered: 206.5,
    });
    expect(t.deliveryCostPct).toBe(10.59); // 826 ÷ 7800
    expect(t.returnPctOrders).toBe(42.86); // 3 ÷ 7
    expect(t.returnPctValue).toBe(24.36); // 1900 ÷ 7800
    expect(t.roiPct).toBe(319.76); // (5168.67 − 1231.33) ÷ 1231.33
  });

  it("December: only W4's refund (negative on the refund date)", () => {
    const t = totals(units, { from: "2026-12-01", to: "2026-12-31" });
    expect(t).toMatchObject({ orders: 0, netSales: 0, refunds: 500, forwardCost: 0, netRealisation: -500 });
  });

  it("courier costs by shipment date (default) or by order date", () => {
    const r = { from: "2026-11-11", to: "2026-11-30" };
    // W1 was ordered on the 10th but shipped on the 11th.
    expect(totals(units, r).forwardCost).toBe(826);
    expect(totals(units, r, true).forwardCost).toBe(696.2); // 826 − 129.80
  });

  it("the channel filter splits everything cleanly (website + direct = all)", () => {
    const w = totals(applyFilters(units, { channel: "WEBSITE", carrier: null, payment: null, state: null, status: null }), NOV);
    const d = totals(applyFilters(units, { channel: "DIRECT", carrier: null, payment: null, state: null, status: null }), NOV);
    const all = totals(units, NOV);
    expect(w.netSales).toBe(6300);
    expect(d.netSales).toBe(1500);
    for (const k of ["orders", "netSales", "forwardCost", "returnCharges", "fees", "netRealisation"] as const) expect(w[k] + d[k]).toBeCloseTo(all[k], 2);
  });

  it("the order list adds up to the totals", () => {
    const sum = (k: keyof ReturnType<typeof orderMoney>) => units.reduce((n, x) => n + Number(orderMoney(x, NOV)[k]), 0);
    const t = totals(units, NOV);
    expect(sum("netSales")).toBeCloseTo(t.netSales, 2);
    expect(sum("forwardCost")).toBeCloseTo(t.forwardCost, 2);
    expect(sum("returnCost")).toBeCloseTo(t.returnCharges, 2);
    expect(sum("net")).toBeCloseTo(t.netRealisation, 2);
  });

  it("product table: units sold / fulfilled / delivered / returned, net value after discounts and returns", () => {
    const p = Object.fromEntries(productTable(units, NOV).map((r) => [r.key, r]));
    // A: W1 2 delivered + W4 3 delivered, 1 returned (W5 cancelled: left out).
    expect(p.A).toMatchObject({ unitsSold: 5, unitsDelivered: 5, unitsReturned: 1, grossValue: 2500, netValue: 2000, returnPct: 20, mainReason: "Damaged" });
    // B: W2 (₹200 off) + W6. C: W3 (RTO, returned) + W6.
    expect(p.B).toMatchObject({ unitsSold: 2, grossValue: 2600, netValue: 2400 });
    expect(p.C).toMatchObject({ unitsSold: 2, unitsReturned: 1, returnedValue: 800, mainReason: "RTO" });
    expect(p["d:dutchcal gold 1ltr"]).toMatchObject({ unitsSold: 2, grossValue: 900, unmapped: true });
  });

  it("courier table: shipments, RTO and return charges per carrier", () => {
    const c = Object.fromEntries(courierTable(units, NOV).map((r) => [r.carrier, r]));
    expect(c.Delhivery).toMatchObject({ shipments: 7, delivered: 5, rto: 2, customerReturns: 1, rtoCharges: 141.6, reverseCharges: 141.6 });
    expect(c.Ekart).toMatchObject({ shipments: 1, forwardCost: 118 });
  });
});
