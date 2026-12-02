import { describe, expect, it } from "vitest";
import { cashFlow, change, computeMetrics, financialYear, groupMetrics, previousPeriod, previousYear, productBreakdown, withGst, type ExternalSale, type ItemFact, type ShipmentFact } from "./metrics";

const base: ShipmentFact = {
  shipmentId: "x",
  day: "2026-11-10",
  month: "2026-11-01",
  courierId: "c1",
  payerId: "c1",
  carrierName: null,
  state: "Delhi",
  city: "Delhi",
  postalCode: "110001",
  customer: "A",
  paymentType: "PREPAID",
  status: "DELIVERED",
  orderValue: 0,
  valuesIncludeGst: true,
  gstPercent: 18,
  weightKg: 0,
  units: 0,
  productCost: 0,
  productCostKnown: true,
  freight: 0,
  codCharge: 0,
  fuel: 0,
  gstOnCharges: 0,
  weightDiscrepancy: 0,
  rtoCharge: 0,
  reverseCharge: 0,
  otherCharge: 0,
  costBasis: "ACTUAL",
  bookingPrice: null,
  bookingCheapestPrice: null,
  rtoReason: null,
  codStatus: null,
  codAmount: null,
  collectedAt: null,
  remittedAt: null,
  remittedAmount: null,
};
const f = (p: Partial<ShipmentFact>): ShipmentFact => ({ ...base, ...p });

// Hand-checked sample (values include 18% GST).
const S1 = f({ shipmentId: "s1", orderValue: 1180, units: 2, productCost: 400, freight: 80, gstOnCharges: 14.4, weightDiscrepancy: 10, weightKg: 1, bookingPrice: 104.4, bookingCheapestPrice: 90 });
const S2 = f({ shipmentId: "s2", paymentType: "COD", orderValue: 2360, units: 1, productCost: 900, freight: 100, gstOnCharges: 18, codCharge: 30, weightKg: 2, state: "Maharashtra", courierId: "c2", payerId: "c2", codStatus: "REMITTED", codAmount: 2360, collectedAt: "2026-11-12T06:00:00Z", remittedAt: "2026-12-03T06:00:00Z", remittedAmount: 2360 });
const S3 = f({ shipmentId: "s3", paymentType: "COD", status: "RTO_DELIVERED", orderValue: 590, units: 1, productCost: 200, freight: 60, rtoCharge: 60, weightKg: 0.5, rtoReason: "CUSTOMER_REFUSED" });
const S4 = f({ shipmentId: "s4", status: "CANCELLED", orderValue: 1000, units: 5, freight: 999 });
const S5 = f({ shipmentId: "s5", status: "LOST", orderValue: 1180, units: 1, productCost: 300, freight: 50, weightKg: 1, costBasis: "ESTIMATED" });
const FACTS = [S1, S2, S3, S4, S5];
const EXT: ExternalSale[] = [{ orderNo: "E1", day: "2026-11-15", customer: "Shop", state: "Delhi", city: "Delhi", paymentType: "PREPAID", sku: "P1", product: "Product 1", category: "Vitamins", qty: 3, value: 1180, valuesIncludeGst: true, gstPercent: 18, cost: 500 }];
const OTHER = [{ month: "2026-11-01", category: "Packaging", amount: 200 }];

describe("GST", () => {
  it("removes or adds GST depending on how the value was recorded", () => {
    expect(withGst(1180, true, 18, "excl")).toBe(1000);
    expect(withGst(1180, true, 18, "incl")).toBe(1180);
    expect(withGst(1000, false, 18, "incl")).toBe(1180);
    expect(withGst(1000, false, 18, "excl")).toBe(1000);
    expect(withGst(1050, true, 5, "excl")).toBe(1000);
  });
});

describe("headline metrics (excl. GST)", () => {
  const m = computeMetrics(FACTS, EXT, OTHER, "excl");

  it("sales: booked, delivered, orders, units, AOV, prepaid/COD split", () => {
    expect(m.bookedSales).toBe(5500); // 1000 + 2000 + 500 + 1000 (lost) + 1000 (imported); cancelled excluded
    expect(m.deliveredSales).toBe(4000); // 1000 + 2000 + 1000 imported
    expect(m.orders).toBe(5);
    expect(m.units).toBe(8);
    expect(m.aov).toBe(1100);
    expect(m.prepaidSales).toBe(3000); // s1 + s5 + E1
    expect(m.codSales).toBe(2500); // s2 + s3
    expect(m.externalSales).toBe(1000);
  });

  it("shipping: spend, per order, per kg, % of sales, weight discrepancy, savings", () => {
    expect(m.forwardShipping).toBe(332.4); // 104.4 + 118 + 60 + 50
    expect(m.codCharges).toBe(30);
    expect(m.shippingSpend).toBe(422.4); // + COD 30 + RTO 60
    expect(m.costPerOrder).toBe(105.6); // ÷ 4 shipments
    expect(m.costPerKg).toBe(93.87); // ÷ 4.5 kg
    expect(m.shippingPctOfSales).toBe(7.68); // 422.4 ÷ 5500
    expect(m.weightDiscrepancy).toBe(10);
    expect(m.savings).toBe(14.4);
    expect(m.savingsOrders).toBe(1);
  });

  it("returns: RTO %, cost of returns, lost/damaged value", () => {
    expect(m.rtoCount).toBe(1);
    expect(m.rtoPct).toBe(33.33); // 1 ÷ (2 delivered + 1 RTO)
    expect(m.lostDamagedCount).toBe(1);
    expect(m.lostDamagedValue).toBe(300); // product cost of the lost parcel
    expect(m.returnCost).toBe(420); // forward 60 + RTO 60 + lost 300
  });

  it("profit: gross, net, margin, ROI, per order", () => {
    expect(m.productCost).toBe(1800); // 400 + 900 delivered + 500 imported
    expect(m.grossProfit).toBe(1477.6); // 4000 − 1800 − 332.4 − 60 − 300 − 30
    expect(m.netProfit).toBe(1277.6); // − 200 other costs
    expect(m.totalCosts).toBe(2722.4);
    expect(m.marginPct).toBe(31.94); // 1277.6 ÷ 4000
    expect(m.roiPct).toBe(46.93); // 1277.6 ÷ 2722.4
    expect(m.profitPerOrder).toBe(425.87); // ÷ 3 delivered orders
  });

  it("data gaps are counted", () => {
    expect(m.shipmentsWithEstimatedCost).toBe(1);
    expect(computeMetrics([f({ costBasis: "NONE", productCostKnown: false })], [], [], "excl")).toMatchObject({ shipmentsWithoutCost: 1, deliveredWithoutProductCost: 1 });
  });

  it("incl. GST changes sales and profit, not costs", () => {
    const g = computeMetrics(FACTS, EXT, OTHER, "incl");
    expect(g.deliveredSales).toBe(4720);
    expect(g.shippingSpend).toBe(422.4);
    expect(g.netProfit).toBe(1997.6);
  });

  it("lost value falls back to the order value excl. GST when the product cost is unknown", () => {
    expect(computeMetrics([f({ status: "DAMAGED", orderValue: 1180, productCostKnown: false })], [], [], "incl").lostDamagedValue).toBe(1000);
  });

  it("empty input gives zeros and no division by zero", () => {
    const e = computeMetrics([], [], [], "excl");
    expect(e).toMatchObject({ bookedSales: 0, aov: null, rtoPct: null, marginPct: null, roiPct: null, costPerKg: null });
  });
});

describe("periods and comparison", () => {
  it("previous period of the same length, previous year, Indian financial year", () => {
    expect(previousPeriod("2026-11-01", "2026-11-30")).toEqual({ from: "2026-10-02", to: "2026-10-31" });
    expect(previousYear("2024-02-29", "2024-03-31")).toEqual({ from: "2023-02-28", to: "2023-03-31" });
    expect(financialYear("2026-02-10")).toEqual({ from: "2025-04-01", to: "2026-03-31", label: "FY 2025-26" });
    expect(financialYear("2026-04-01").from).toBe("2026-04-01");
  });
  it("% change", () => {
    expect(change(150, 100)).toBe(50);
    expect(change(-50, -100)).toBe(50);
    expect(change(10, 0)).toBeNull();
    expect(change(null, 5)).toBeNull();
  });
});

describe("breakdowns", () => {
  it("groups by state; other costs only count in monthly groups", () => {
    const g = groupMetrics(FACTS, EXT, OTHER, "excl", (x) => x.state, (e) => e.state);
    const delhi = g.find((r) => r.key === "Delhi")!.metrics;
    expect(delhi.deliveredSales).toBe(2000); // s1 + E1
    expect(delhi.otherCosts).toBe(0);
    const months = groupMetrics(FACTS, EXT, OTHER, "excl", (x) => x.month, (e) => `${e.day.slice(0, 7)}-01`, (k) => k, true);
    expect(months).toHaveLength(1);
    expect(months[0]!.metrics.netProfit).toBe(1277.6);
  });

  it("per product: units, sales, cost and contribution of delivered lines", () => {
    const items: ItemFact[] = [
      { shipmentId: "s1", sku: "P1", name: "Product 1", category: "Vitamins", qty: 2, lineValue: 1180, lineCost: 400, costKnown: true },
      { shipmentId: "s3", sku: "P1", name: "Product 1", category: "Vitamins", qty: 1, lineValue: 590, lineCost: 200, costKnown: true },
      { shipmentId: "s2", sku: "P2", name: "Product 2", category: "Minerals", qty: 1, lineValue: 2360, lineCost: null, costKnown: false },
      { shipmentId: "s4", sku: "P1", name: "Product 1", category: "Vitamins", qty: 5, lineValue: 1000, lineCost: 0, costKnown: true },
    ];
    const rows = productBreakdown(items, FACTS, EXT, "excl");
    const p1 = rows.find((r) => r.sku === "P1")!;
    // s1 (delivered) 1000 + s3 (RTO) 500 + imported 1000; cancelled s4 excluded
    expect(p1).toMatchObject({ units: 6, sales: 2500, rtoUnits: 1, cost: 900, contribution: 1100 }); // delivered 1000 + 1000 − (400 + 500)
    expect(rows.find((r) => r.sku === "P2")).toMatchObject({ sales: 2000, cost: null, contribution: null });
  });

  it("cash flow: COD collected / remitted / pending by month, courier spend", () => {
    const rows = cashFlow([...FACTS, f({ shipmentId: "s6", paymentType: "COD", codStatus: "COLLECTED", codAmount: 500, collectedAt: "2026-11-20T06:00:00Z", freight: 40 })]);
    expect(rows).toEqual([
      { month: "2026-11-01", codCollected: 2860, codRemitted: 0, codPending: 500, courierSpend: 462.4 },
      { month: "2026-12-01", codCollected: 0, codRemitted: 2360, codPending: 0, courierSpend: 0 },
    ]);
  });
});
