import { describe, expect, it } from "vitest";
import { guessMapping, recordsFromReport, reportDate } from "./report";

const HEADERS = ["Waybill", "Order ID", "Consignee Name", "Consignee Contact", "Consignee Address", "Destination City", "State", "Pincode", "Product Description", "SKU", "Quantity", "Weight", "Payment Mode", "COD Amount", "Pickup Date"];

describe("courier report import", () => {
  it("guesses the mapping from common export headers", () => {
    const m = guessMapping(HEADERS, null);
    expect(m).toMatchObject({ awb: "Waybill", order_no: "Order ID", customer_name: "Consignee Name", phone: "Consignee Contact", address: "Consignee Address", city: "Destination City", postal_code: "Pincode", product: "Product Description", qty: "Quantity", payment: "Payment Mode", cod_amount: "COD Amount", pickup_date: "Pickup Date" });
  });

  it("prefers the saved mapping and remembers 'not in the file'", () => {
    const m = guessMapping(["Tracking No", "Ref", "Name"], { awb: "Tracking No", order_no: "Ref", customer_name: null });
    expect(m.awb).toBe("Tracking No");
    expect(m.order_no).toBe("Ref");
    expect(m.customer_name).toBeNull();
  });

  it("merges product rows of the same AWB and reads COD, weight and dates", () => {
    const table = [
      HEADERS,
      ["1490012345678", "ORD-1", "Ravi Kumar", "9876543210", "12 MG Road", "Pune", "Maharashtra", "411001", "Multivitamin", "NUT-MULTI-60", "2", "1.2", "COD", "1299", "30/11/2026 14:05"],
      ["1490012345678", "ORD-1", "Ravi Kumar", "9876543210", "12 MG Road", "Pune", "Maharashtra", "411001", "Vitamin D3", "NUT-VITD-60", "1", "1.2", "COD", "1299", "30/11/2026 14:05"],
      ["", "ORD-2", "No AWB", "", "", "", "", "", "", "", "", "", "", "", ""],
      ["FMPC0012345678", "ORD-3", "Meera", "", "", "Kochi", "Kerala", "682011", "", "", "", "500", "Prepaid", "", "2026-11-29"],
    ];
    const r = recordsFromReport(table, guessMapping(HEADERS, null));
    expect(r.rows).toBe(4);
    expect(r.withoutAwb).toBe(1);
    expect(r.records).toHaveLength(2);
    expect(r.records[0]).toMatchObject({
      awb: "1490012345678",
      orderNo: "ORD-1",
      paymentType: "COD",
      codAmount: 1299,
      weightKg: 1.2,
      pickupDate: "2026-11-30T14:05:00+05:30",
      items: [
        { sku: "NUT-MULTI-60", name: "Multivitamin", qty: 2 },
        { sku: "NUT-VITD-60", name: "Vitamin D3", qty: 1 },
      ],
    });
    expect(r.records[1]).toMatchObject({ awb: "FMPC0012345678", paymentType: "PREPAID", weightKg: 0.5, pickupDate: "2026-11-29T00:00:00+05:30" });
  });

  it("needs an AWB column and flags Excel-mangled AWBs", () => {
    expect(recordsFromReport([["A"], ["1"]], {}).problems[0]).toMatch(/AWB/);
    const r = recordsFromReport([["AWB"], ["1.49E+12"]], { awb: "AWB" });
    expect(r.records).toHaveLength(0);
    expect(r.problems[0]).toMatch(/Excel/);
  });

  it("reads common date formats as India time", () => {
    expect(reportDate("2026-11-30 09:30:00")).toBe("2026-11-30T09:30:00+05:30");
    expect(reportDate("1-12-2026")).toBe("2026-12-01T00:00:00+05:30");
    expect(reportDate("soon")).toBeNull();
  });
});
