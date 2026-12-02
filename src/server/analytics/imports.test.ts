import { describe, expect, it } from "vitest";
import { parseProductsFile, parseSalesFile } from "./imports";
import { rangeFor } from "./filters";

const csv = (s: string) => s.trim().split("\n").map((l) => l.split(","));

describe("product costs upload", () => {
  it("reads cost / price / category / GST; empty cells leave values unchanged; bad numbers reported", () => {
    const p = parseProductsFile(csv(`
SKU,Name,Cost Price,Selling Price,Category,GST %
VIT-C,Vitamin C,120,499,Vitamins,18%
ZN,,,,Minerals,
BAD,Bad,abc,10,,
`));
    expect(p.rows[0]).toEqual({ sku: "VIT-C", name: "Vitamin C", cost_price: 120, selling_price: 499, category: "Vitamins", gst_percent: 18 });
    expect(p.rows[1]).toEqual({ sku: "ZN", category: "Minerals" });
    expect(p.problems).toEqual([`Row 4: cost_price "abc" isn't a valid amount.`]);
    expect(parseProductsFile(csv("name\nx")).problems[0]).toMatch(/Column needed: sku/);
  });
});

describe("sales import", () => {
  it("reads accounting exports with common header names", () => {
    const p = parseSalesFile(csv(`
Invoice No,Invoice Date,Party Name,Place of Supply,Item Code,Item Name,Quantity,Amount,Payment Mode
INV-1,15-11-2026,Shop A,Delhi,VIT-C,Vitamin C,3,1497,Prepaid
INV-2,2026-11-16,Shop B,Punjab,,,1,500,COD
INV-3,,Shop C,Goa,,,1,100,
`));
    expect(p.rows).toEqual([
      { order_no: "INV-1", sale_date: "2026-11-15", customer: "Shop A", state: "Delhi", city: null, postal_code: null, payment_type: "PREPAID", sku: "VIT-C", product: "Vitamin C", category: null, qty: 3, value: 1497, cost: null },
      { order_no: "INV-2", sale_date: "2026-11-16", customer: "Shop B", state: "Punjab", city: null, postal_code: null, payment_type: "COD", sku: "", product: null, category: null, qty: 1, value: 500, cost: null },
    ]);
    expect(p.problems).toEqual(["Row 4: needs an order no., a date and a value."]);
    expect(parseSalesFile(csv("customer\nx")).problems[0]).toMatch(/order_no, date, value/);
  });
});

describe("date presets (IST)", () => {
  const now = Date.parse("2026-12-02T10:00:00+05:30");
  it("this / last month, quarter, financial years, custom", () => {
    expect(rangeFor("this_month", null, null, now)).toEqual({ from: "2026-12-01", to: "2026-12-02", preset: "this_month" });
    expect(rangeFor("last_month", null, null, now)).toEqual({ from: "2026-11-01", to: "2026-11-30", preset: "last_month" });
    expect(rangeFor("quarter", null, null, now)).toEqual({ from: "2026-10-01", to: "2026-12-02", preset: "quarter" });
    expect(rangeFor("fy", null, null, now)).toEqual({ from: "2026-04-01", to: "2026-12-02", preset: "fy" });
    expect(rangeFor("last_fy", null, null, now)).toEqual({ from: "2025-04-01", to: "2026-03-31", preset: "last_fy" });
    expect(rangeFor("custom", "2026-11-30", "2026-11-01", now)).toEqual({ from: "2026-11-01", to: "2026-11-30", preset: "custom" });
    expect(rangeFor("last_month", null, null, Date.parse("2026-01-10T10:00:00+05:30"))).toEqual({ from: "2025-12-01", to: "2025-12-31", preset: "last_month" });
  });
});
