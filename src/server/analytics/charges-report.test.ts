import { describe, expect, it } from "vitest";
import { guessChargeMapping, parseChargesReport } from "./charges-report";

const csv = (s: string) => s.trim().split("\n").map((l) => l.split(","));

describe("courier charges report", () => {
  const t = csv(`
AWB Number,Freight Charges,COD Charges,Fuel Surcharge,GST,Weight Discrepancy,RTO Charges,Total Amount
1001,80,0,8,15.84,0,0,103.84
1002,100,30,10,25.2,20,0,185.2
1002,0,0,0,0,10,0,10
1003,60,0,6,11.88,0,60,137.88
,5,0,0,0,0,0,5
`);
  const m = guessChargeMapping(t[0]!);

  it("guesses columns", () => {
    expect(m).toMatchObject({ awb: "AWB Number", freight: "Freight Charges", cod: "COD Charges", fuel: "Fuel Surcharge", gst: "GST", weight_discrepancy: "Weight Discrepancy", rto: "RTO Charges", total: "Total Amount" });
  });

  it("charges per AWB by kind; repeated AWB rows add up; total ignored when there is a breakdown", () => {
    const p = parseChargesReport(t, m);
    expect(p.skipped).toBe(1);
    expect(p.rows.find((r) => r.awb === "1002")!.lines).toEqual([
      { kind: "FREIGHT", amount: 100 },
      { kind: "COD", amount: 30 },
      { kind: "FUEL", amount: 10 },
      { kind: "GST", amount: 25.2 },
      { kind: "WEIGHT_DISCREPANCY", amount: 30 },
    ]);
    expect(p.rows.find((r) => r.awb === "1003")!.lines).toContainEqual({ kind: "RTO", amount: 60 });
  });

  it("only a total column: it counts as freight", () => {
    const only = csv("AWB,Billed Amount\nA1,120\nA2,");
    const p = parseChargesReport(only, guessChargeMapping(only[0]!));
    expect(p.rows).toEqual([{ awb: "A1", lines: [{ kind: "FREIGHT", amount: 120 }] }]);
  });

  it("needs the AWB and at least one charge column", () => {
    expect(parseChargesReport(csv("Freight\n10"), { freight: "Freight" }).problems[0]).toMatch(/AWB/);
    expect(parseChargesReport(csv("AWB\nA1"), { awb: "AWB" }).problems[0]).toMatch(/charge column/);
  });
});
