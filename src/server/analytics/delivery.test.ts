import { describe, expect, it } from "vitest";
import { computeOrder, costParts, groupBy, insights, periodKey, priceBand, summarise, weightSlab, type ChargeSettings, type OrderFact, type OrderRow } from "./delivery";

// Gateway 2 % + ₹3, Shopify 0.5 %, GST on charges 18 %. Every expected number below was worked
// out by hand from these inputs (not copied from the code's output).
const S: ChargeSettings = { gatewayFeePercent: 2, gatewayFixedFee: 3, shopifyFeePercent: 0.5, gstPercent: 18, alertPercent: 15 };

function fact(id: string, over: { paymentType: "COD" | "PREPAID"; status: string; selling: Partial<OrderFact["selling"]>; charges: Partial<OrderFact["charges"]>; weightKg?: number; state?: string; carrier?: string }): OrderFact {
  return {
    shipmentId: id,
    orderNo: id,
    awb: `AWB-${id}`,
    day: "2026-11-20",
    customer: `Customer ${id}`,
    state: over.state ?? "Punjab",
    postalCode: "143001",
    carrier: over.carrier ?? "Delhivery",
    paymentType: over.paymentType,
    status: over.status,
    weightKg: over.weightKg ?? 1,
    selling: { source: "shopify", sellingPrice: 0, discount: 0, shippingCharged: 0, gstCollected: 0, finalOrderValue: 0, chargedAtOrder: 0, ...over.selling },
    charges: { freight: 0, cod: 0, rto: 0, reverse: 0, weightDiscrepancy: 0, fuel: 0, other: 0, gst: 0, basis: "QUOTED", includeGst: false, ...over.charges },
  };
}

// A. COD, delivered. Selling ₹1,000 + ₹50 shipping, GST collected 160.17. Freight 80 + COD 30 (excl. GST).
const A = fact("A", { paymentType: "COD", status: "DELIVERED", selling: { sellingPrice: 1000, shippingCharged: 50, gstCollected: 160.17, finalOrderValue: 1050, chargedAtOrder: 1050 }, charges: { freight: 80, cod: 30 }, carrier: "Delhivery" });
// B. Prepaid, delivered. ₹2,000, GST 305.08. Delhivery rate ₹118 incl. GST (no GST line).
const B = fact("B", { paymentType: "PREPAID", status: "DELIVERED", selling: { sellingPrice: 2000, gstCollected: 305.08, finalOrderValue: 2000, chargedAtOrder: 2000 }, charges: { freight: 118, includeGst: true, basis: "ESTIMATED" }, weightKg: 2.5, state: "Bihar", carrier: "Ekart" });
// C. COD, RTO. ₹800. Freight 70 + COD 25, no RTO charge known (assumed = forward freight 70).
const C = fact("C", { paymentType: "COD", status: "RTO_DELIVERED", selling: { sellingPrice: 800, gstCollected: 122.03, finalOrderValue: 800, chargedAtOrder: 800 }, charges: { freight: 70, cod: 25 }, carrier: "Delhivery" });
// D. Prepaid ₹1,500, delivered then returned (reverse pickup) and refunded: Shopify now shows ₹0.
//    Actual charges: freight 90 + reverse 120, GST line 37.80.
const D = fact("D", { paymentType: "PREPAID", status: "DELIVERED", selling: { sellingPrice: 0, finalOrderValue: 0, chargedAtOrder: 1500 }, charges: { freight: 90, reverse: 120, gst: 37.8, basis: "ACTUAL" }, carrier: "Ekart" });
// E. Prepaid, delivered, ₹100 discount: ₹900 after discount, GST 137.29. Freight 60 + weight discrepancy 20 + fuel 5.
const E = fact("E", { paymentType: "PREPAID", status: "DELIVERED", selling: { sellingPrice: 900, discount: 100, gstCollected: 137.29, finalOrderValue: 900, chargedAtOrder: 900 }, charges: { freight: 60, weightDiscrepancy: 20, fuel: 5 }, weightKg: 0.4, carrier: "Delhivery" });

const rows = [A, B, C, D, E].map((f) => computeOrder(f, S)!);
const [a, b, c, d, e] = rows as [OrderRow, OrderRow, OrderRow, OrderRow, OrderRow];

describe("delivery analytics: five orders checked by hand", () => {
  it("A. COD delivered: GST 18 % on 110 = 19.80; TDC 129.80; no gateway fee on COD", () => {
    expect(a).toMatchObject({ bucket: "DELIVERED", courierGst: 19.8, totalDeliveryCost: 129.8, gatewayFee: 0, shopifyFee: 0, feesGst: 0, totalSellingCharges: 129.8 });
    expect(a.netRealisation).toBe(760.03); // 1050 − 160.17 − 129.80
    expect(a.deliveryCostPct).toBe(12.98); // 129.80 ÷ 1000
    expect(a.roiPct).toBe(485.54); // (760.03 − 129.80) ÷ 129.80
  });

  it("B. prepaid delivered: GST taken out of a GST-inclusive rate; gateway 2 % + ₹3, Shopify 0.5 %, GST on fees", () => {
    expect(b).toMatchObject({ freight: 100, courierGst: 18, totalDeliveryCost: 118, gatewayFee: 43, shopifyFee: 10, feesGst: 9.54, totalSellingCharges: 180.54, estimated: true });
    expect(b.netRealisation).toBe(1514.38); // 2000 − 305.08 − 180.54
    expect(b.roiPct).toBe(738.81); // 1333.84 ÷ 180.54
  });

  it("C. COD RTO: RTO freight assumed = forward freight; sale counts as ₹0; RTO loss = freight + RTO freight + their GST", () => {
    expect(c).toMatchObject({ bucket: "RTO", rtoFreight: 70, courierGst: 29.7, totalDeliveryCost: 194.7, sellingPrice: 0, listedPrice: 800, estimated: true });
    expect(c.netRealisation).toBe(-194.7);
    expect(c.roiPct).toBe(-200);
    expect(c.rtoLoss).toBe(165.2); // 70 + 70 + 29.70 × 140 ÷ 165
    expect(c.deliveryCostPct).toBeNull();
  });

  it("D. customer return: reverse freight counted, explicit GST line used, fees on the amount charged at order", () => {
    expect(d).toMatchObject({ bucket: "RETURNED", reverseFreight: 120, courierGst: 37.8, totalDeliveryCost: 247.8, gatewayFee: 33, shopifyFee: 7.5, feesGst: 7.29, totalSellingCharges: 295.59, rtoLoss: 0 });
    expect(d.netRealisation).toBe(-295.59);
    expect(d.roiPct).toBe(-200);
  });

  it("E. discounted order: selling price is after the discount; other charges = weight discrepancy + fuel", () => {
    expect(e).toMatchObject({ sellingPrice: 900, discount: 100, otherCharges: 25, courierGst: 15.3, totalDeliveryCost: 100.3, gatewayFee: 21, shopifyFee: 4.5, feesGst: 4.59, totalSellingCharges: 130.39 });
    expect(e.netRealisation).toBe(632.32); // 900 − 137.29 − 130.39
    expect(e.deliveryCostPct).toBe(11.14);
    expect(e.roiPct).toBe(384.95); // 501.93 ÷ 130.39
  });

  it("totals and ratios over the five orders", () => {
    const s = summarise(rows);
    expect(s).toMatchObject({ orders: 5, delivered: 3, rto: 1, returned: 1, sales: 3900, totalDeliveryCost: 790.6, totalSellingCharges: 931.02, netRealisation: 2416.44, rtoLoss: 165.2, shippingCharged: 50 });
    expect(s.deliveryCostPct).toBe(20.27); // 790.60 ÷ 3900
    expect(s.roiPct).toBe(159.55); // (2416.44 − 931.02) ÷ 931.02
    expect(s.rtoPct).toBe(25); // 1 ÷ (3 + 1)
    expect(s.shippingRecoveryPct).toBe(6.32); // 50 ÷ 790.60
    expect(s.costPerOrder).toBe(158.12); // 790.60 ÷ 5
    expect(s.costPerDelivered).toBe(263.53); // 790.60 ÷ 3
    expect(s.costPerKg).toBe(134); // 790.60 ÷ 5.9 kg (1 + 2.5 + 1 + 1 + 0.4)
    // The donut's parts add up to the total selling charges.
    expect(costParts(s).reduce((n, p) => n + p.value, 0)).toBeCloseTo(s.totalSellingCharges, 2);
  });

  it("COD vs prepaid: average selling charges per order", () => {
    const by = Object.fromEntries(groupBy(rows, (r) => r.paymentType).map((g) => [g.key, g.summary]));
    expect(by.COD!.sellingChargesPerOrder).toBe(162.25); // (129.80 + 194.70) ÷ 2
    expect(by.PREPAID!.sellingChargesPerOrder).toBe(202.17); // (180.54 + 295.59 + 130.39) ÷ 3
  });

  it("group totals add up to the overall totals (filters and tables stay consistent)", () => {
    const all = summarise(rows);
    for (const key of [(r: OrderRow) => r.carrier, (r: OrderRow) => r.state ?? "", priceBand, weightSlab, (r: OrderRow) => r.paymentType]) {
      const g = groupBy(rows, key);
      expect(g.reduce((n, x) => n + x.summary.orders, 0)).toBe(all.orders);
      expect(g.reduce((n, x) => n + x.summary.totalSellingCharges, 0)).toBeCloseTo(all.totalSellingCharges, 2);
      expect(g.reduce((n, x) => n + x.summary.netRealisation, 0)).toBeCloseTo(all.netRealisation, 2);
    }
  });

  it("price bands use the order's own price; weight slabs the dead weight", () => {
    expect(rows.map(priceBand)).toEqual(["c", "d", "b", "a", "b"]); // 1000, 2000, 800, 0 (refunded), 900
    expect(rows.map(weightSlab)).toEqual(["b", "d", "b", "b", "a"]);
  });

  it("alerts: orders over the limit, couriers by RTO loss, states by lowest ROI", () => {
    const i = insights(rows, 10);
    expect(i.overLimit.map((r) => r.orderNo)).toEqual(["A", "E"]); // 12.98 %, 11.14 %
    expect(i.rtoLossByCourier).toEqual([{ name: "Delhivery", value: 165.2 }]);
    expect(i.lowestRoiStates).toEqual([{ name: "Punjab", value: expect.any(Number), orders: 4 }]); // Bihar has 1 order
  });

  it("cancelled orders are left out; a delivered order with a reverse charge is a return", () => {
    expect(computeOrder(fact("X", { paymentType: "COD", status: "CANCELLED", selling: {}, charges: { freight: 50 } }), S)).toBeNull();
    expect(computeOrder(fact("Y", { paymentType: "COD", status: "IN_TRANSIT", selling: { sellingPrice: 500, finalOrderValue: 500 }, charges: { freight: 50 } }), S)!.bucket).toBe("IN_TRANSIT");
  });

  it("time buckets: day, Monday of the week, first of the month", () => {
    expect(periodKey("2026-11-20", "day")).toBe("2026-11-20");
    expect(periodKey("2026-11-20", "week")).toBe("2026-11-16"); // Friday → Monday
    expect(periodKey("2026-11-16", "week")).toBe("2026-11-16");
    expect(periodKey("2026-11-22", "week")).toBe("2026-11-16"); // Sunday
    expect(periodKey("2026-11-20", "month")).toBe("2026-11-01");
  });
});
