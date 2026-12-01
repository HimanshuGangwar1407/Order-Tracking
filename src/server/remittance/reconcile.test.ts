import { describe, expect, it } from "vitest";
import { evaluateCod } from "./reconcile";
import { expectedRemittanceOn } from "./save";
import { daysBetween, summarizeCod, type CodRow, type RemittanceRow } from "./summary";

const base = { amount: 1000, status: "COLLECTED" as const, remittedAmount: null, expectedOn: "2026-11-25", remittanceRefs: [] as string[] };

describe("COD reconciliation", () => {
  it("flags delivered COD that is past its expected date and in no remittance", () => {
    const f = evaluateCod(base, "2026-12-01");
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ type: "COD_NOT_REMITTED" });
    expect(f[0]!.details).toMatch(/expected by 2026-11-25 \(6 days overdue\)/);
    expect(evaluateCod(base, "2026-11-25")).toEqual([]); // due today: not overdue yet
  });

  it("flags a remitted amount that differs from our COD by more than ₹1", () => {
    expect(evaluateCod({ ...base, status: "REMITTED", remittedAmount: 999.5, remittanceRefs: ["R1"] }, "2026-12-01")).toEqual([]);
    const f = evaluateCod({ ...base, status: "REMITTED", remittedAmount: 900, remittanceRefs: ["R1"] }, "2026-12-01");
    expect(f.map((x) => x.type)).toEqual(["COD_MISMATCH"]);
    expect(f[0]!.details).toMatch(/difference ₹-100/);
  });

  it("flags an AWB listed in two remittances", () => {
    const f = evaluateCod({ ...base, status: "REMITTED", remittedAmount: 1000, remittanceRefs: ["R1", "R2"] }, "2026-12-01");
    expect(f.map((x) => x.type)).toEqual(["COD_REMITTED_TWICE"]);
    expect(f[0]!.details).toMatch(/2 remittances: R1, R2/);
  });

  it("raises nothing for COD not yet delivered", () => {
    expect(evaluateCod({ ...base, status: "PENDING", expectedOn: null }, "2026-12-01")).toEqual([]);
  });
});

describe("dates", () => {
  it("expected remittance date = delivery day (IST) + cycle days", () => {
    expect(expectedRemittanceOn("2026-11-20T20:00:00Z", 7)).toBe("2026-11-28"); // 21 Nov 01:30 IST + 7
    expect(expectedRemittanceOn("2026-11-20T10:00:00Z", 0)).toBe("2026-11-20");
    expect(daysBetween("2026-11-25", "2026-12-01")).toBe(6);
  });
});

describe("summary cards", () => {
  const cods: CodRow[] = [
    { courierId: "A", amount: 500, status: "REMITTED", collectedOn: "2026-11-10", expectedOn: "2026-11-17", remittedAmount: 500 },
    { courierId: "A", amount: 300, status: "COLLECTED", collectedOn: "2026-11-20", expectedOn: "2026-11-27", remittedAmount: null },
    { courierId: "B", amount: 200, status: "COLLECTED", collectedOn: "2026-11-29", expectedOn: "2026-12-06", remittedAmount: null },
    { courierId: "B", amount: 999, status: "PENDING", collectedOn: null, expectedOn: null, remittedAmount: null }, // not delivered
    { courierId: "A", amount: 50, status: "COLLECTED", collectedOn: "2026-10-01", expectedOn: "2026-10-08", remittedAmount: null }, // outside range
  ];
  const remittances: RemittanceRow[] = [
    { courierId: "A", remittedOn: "2026-11-18", status: "REMITTED", gross: 500, deductions: 70, net: 430 },
    { courierId: "B", remittedOn: "2026-11-30", status: "PROCESSING", gross: 200, deductions: 0, net: 200 },
    { courierId: "A", remittedOn: "2026-10-05", status: "REMITTED", gross: 100, deductions: 10, net: 90 }, // outside range
  ];
  const range = { from: "2026-11-01", to: "2026-11-30" };

  it("totals for all couriers", () => {
    expect(summarizeCod(cods, remittances, range, "2026-12-01")).toEqual({
      deliveredCod: 1000,
      deliveredCount: 3,
      remittedGross: 500,
      remittedNet: 430,
      remittances: 1,
      deductions: 70,
      pending: 500,
      pendingCount: 2,
      overdue: 300,
      overdueCount: 1,
      inProcess: 200,
    });
  });

  it("per courier", () => {
    expect(summarizeCod(cods, remittances, range, "2026-12-01", "B")).toMatchObject({ deliveredCod: 200, remittedGross: 0, pending: 200, overdue: 0, inProcess: 200 });
  });
});
