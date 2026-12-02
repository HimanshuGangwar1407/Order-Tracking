import { describe, expect, it } from "vitest";
import { guessRemittanceMapping, money, parseRemittanceReport, remittanceMath, remittanceStatus } from "./report";

const csv = (s: string) => s.trim().split("\n").map((l) => l.split(","));

// Sample layouts (made-up values) shaped like courier exports: one row per shipment.
const PER_SHIPMENT = csv(`
Remittance ID,UTR No,Remittance Date,AWB Number,Order ID,COD Amount,Delivered Date,Freight Charges,COD Charges,Net Amount
CRF1001,UTIB0001234,28-11-2026,1001,ORD-1,500,20-11-2026,60,10,430
CRF1001,UTIB0001234,28-11-2026,1002,ORD-2,1200.50,21-11-2026,80,24,1096.50
CRF1002,UTIB0005678,30-11-2026,1003,ORD-3,999,25-11-2026,70,20,909
`);

// One row per remittance: totals only, no AWB.
const PER_REMITTANCE = csv(`
Payout ID,UTR,Payment Date,Gross Amount,Freight,RTO Charges,Other Deductions,Amount Paid,Status
P-77,HDFC0099,2026-11-29,"10000",1500,300,(200),8000,Paid
P-78,,2026-12-01,5000,0,0,0,5000,Processing
`.replace(/"/g, ""));

describe("column mapping", () => {
  it("guesses common header names", () => {
    const m = guessRemittanceMapping(PER_SHIPMENT[0]!);
    expect(m).toMatchObject({ remittance_ref: "Remittance ID", utr: "UTR No", remitted_on: "Remittance Date", awb: "AWB Number", order_no: "Order ID", cod_amount: "COD Amount", delivered_on: "Delivered Date", freight: "Freight Charges", cod_charges: "COD Charges", net_amount: "Net Amount" });
    expect(guessRemittanceMapping(PER_REMITTANCE[0]!)).toMatchObject({ remittance_ref: "Payout ID", utr: "UTR", remitted_on: "Payment Date", gross_amount: "Gross Amount", freight: "Freight", rto_charges: "RTO Charges", other_deductions: "Other Deductions", net_amount: "Amount Paid", status: "Status", awb: null });
  });

  it("prefers the saved mapping and keeps 'not in the file' choices", () => {
    const m = guessRemittanceMapping(PER_SHIPMENT[0]!, { net_amount: null, cod_charges: "Net Amount", totals_repeated: true });
    expect(m.net_amount).toBeNull();
    expect(m.cod_charges).toBe("Net Amount");
    expect(m.totals_repeated).toBe(true);
  });
});

describe("amounts and status", () => {
  it("reads money in report formats", () => {
    expect(money("₹1,234.50")).toBe(1234.5);
    expect(money("(120.00)")).toBe(-120);
    expect(money("-35")).toBe(-35);
    expect(money("Rs. 99")).toBe(99);
    expect(money("")).toBeNull();
    expect(money("n/a")).toBeNull();
  });

  it("net = gross − deductions; deductions are positive whatever the sign; flags a report whose net disagrees", () => {
    const d = { freight: -100, codCharges: 20, rtoCharges: 0, other: 5.555 };
    expect(remittanceMath({ gross: 1000, itemsTotal: 0, deductions: d, net: null })).toMatchObject({ gross: 1000, totalDeductions: 125.56, net: 874.44, mismatch: false });
    expect(remittanceMath({ gross: null, itemsTotal: 700, deductions: { freight: 0, codCharges: 0, rtoCharges: 0, other: 0 }, net: null })).toMatchObject({ gross: 700, net: 700 });
    expect(remittanceMath({ gross: 1000, itemsTotal: 0, deductions: d, net: 874 }).mismatch).toBe(false); // within ₹1
    expect(remittanceMath({ gross: 1000, itemsTotal: 0, deductions: d, net: 900 }).mismatch).toBe(true);
  });

  it("maps status words", () => {
    expect(remittanceStatus("Paid", false)).toBe("REMITTED");
    expect(remittanceStatus("Remitted", false)).toBe("REMITTED");
    expect(remittanceStatus("In Process", true)).toBe("PROCESSING");
    expect(remittanceStatus("Pending", true)).toBe("PENDING");
    expect(remittanceStatus(null, true)).toBe("REMITTED");
    expect(remittanceStatus(null, false)).toBe("PENDING");
  });
});

describe("per-shipment report", () => {
  const parsed = parseRemittanceReport(PER_SHIPMENT, guessRemittanceMapping(PER_SHIPMENT[0]!));

  it("groups rows by remittance and sums per-row amounts", () => {
    expect(parsed.problems).toEqual([]);
    expect(parsed.remittances.map((r) => r.ref)).toEqual(["CRF1002", "CRF1001"]); // newest first
    const r = parsed.remittances.find((x) => x.ref === "CRF1001")!;
    expect(r).toMatchObject({ utr: "UTIB0001234", remittedOn: "2026-11-28", status: "REMITTED", gross: 1700.5, totalDeductions: 174, net: 1526.5, rows: 2 });
    expect(r.deductions).toEqual({ freight: 140, codCharges: 34, rtoCharges: 0, other: 0 });
    expect(r.items).toEqual([
      expect.objectContaining({ awb: "1001", orderNo: "ORD-1", codAmount: 500, deliveredOn: "2026-11-20" }),
      expect.objectContaining({ awb: "1002", orderNo: "ORD-2", codAmount: 1200.5, deliveredOn: "2026-11-21" }),
    ]);
    expect(r.warnings).toEqual([]);
  });

  it("counts a repeated AWB once and warns", () => {
    const dup = parseRemittanceReport([...PER_SHIPMENT, PER_SHIPMENT[1]!], guessRemittanceMapping(PER_SHIPMENT[0]!));
    const r = dup.remittances.find((x) => x.ref === "CRF1001")!;
    expect(r.items).toHaveLength(2);
    expect(r.gross).toBe(1700.5);
    expect(r.warnings[0]).toMatch(/AWB 1001 appears more than once/);
  });

  it("totals repeated on every row are taken once", () => {
    const t = csv(`
Remittance ID,UTR,Date,AWB,COD Amount,Net Amount
R1,U1,2026-11-28,A1,500,1450
R1,U1,2026-11-28,A2,1000,1450
`);
    const m = { ...guessRemittanceMapping(t[0]!), remitted_on: "Date", totals_repeated: true };
    const r = parseRemittanceReport(t, m).remittances[0]!;
    expect(r).toMatchObject({ gross: 1500, net: 1450 });
    expect(r.warnings[0]).toMatch(/net ₹1450 in the report differs from gross ₹1500 − deductions ₹0/);
  });

  it("uses a per-row gross column as each shipment's COD when there is no COD column", () => {
    const t = csv(`
UTR,AWB,Gross Amount
U9,A1,300
U9,A2,200
`);
    const r = parseRemittanceReport(t, guessRemittanceMapping(t[0]!)).remittances[0]!;
    expect(r.ref).toBe("U9"); // grouped by UTR when there is no remittance id
    expect(r.items.map((i) => i.codAmount)).toEqual([300, 200]);
    expect(r.gross).toBe(500);
  });

  it("skips rows without a remittance id or UTR, flags Excel-mangled AWBs", () => {
    const t = csv(`
Remittance ID,AWB,COD Amount
,A1,100
R1,1.23457E+11,200
`);
    const p = parseRemittanceReport(t, guessRemittanceMapping(t[0]!));
    expect(p.skipped).toBe(1);
    expect(p.problems.join(" ")).toMatch(/1 row without a remittance ID or UTR skipped/);
    expect(p.problems.join(" ")).toMatch(/scientific notation/);
  });

  it("needs a remittance id or UTR column", () => {
    const t = csv(`AWB,COD Amount\nA1,100`);
    expect(parseRemittanceReport(t, guessRemittanceMapping(t[0]!)).problems[0]).toMatch(/Map the remittance ID or the UTR column/);
  });
});

describe("per-remittance report (totals only)", () => {
  it("reads gross, deductions (any sign), net and status", () => {
    const p = parseRemittanceReport(PER_REMITTANCE, guessRemittanceMapping(PER_REMITTANCE[0]!));
    const [p78, p77] = p.remittances;
    expect(p77).toMatchObject({ ref: "P-77", utr: "HDFC0099", remittedOn: "2026-11-29", status: "REMITTED", gross: 10000, totalDeductions: 2000, net: 8000, items: [] });
    expect(p77!.deductions).toEqual({ freight: 1500, codCharges: 0, rtoCharges: 300, other: 200 });
    expect(p77!.warnings).toEqual([]);
    expect(p78).toMatchObject({ ref: "P-78", utr: null, status: "PROCESSING", net: 5000 });
  });
});

describe("AWB spelling", () => {
  it("keeps the report's spelling and treats case variants as the same AWB", () => {
    const t = csv(`
Remittance ID,AWB,COD Amount
R1,e2eAb1,100
R1,E2EAB1,100
R1,  x 9 ,50
`);
    const r = parseRemittanceReport(t, guessRemittanceMapping(t[0]!)).remittances[0]!;
    expect(r.items.map((i) => i.awb)).toEqual(["e2eAb1", "x9"]);
    expect(r.warnings[0]).toMatch(/appears more than once/);
  });
});

describe("per-AWB deductions become the shipment's actual charges", () => {
  it("per-row freight / COD charges are kept per shipment (not when totals repeat)", async () => {
    const { remittanceChargeLines } = await import("./save");
    const p = parseRemittanceReport(PER_SHIPMENT, guessRemittanceMapping(PER_SHIPMENT[0]!));
    const item = p.remittances.find((r) => r.ref === "CRF1001")!.items[0]!;
    expect(item.charges).toEqual({ freight: 60, codCharges: 10, rtoCharges: 0, other: 0 });
    expect(remittanceChargeLines("s1", item, "CRF1001")).toEqual([
      { shipment_id: "s1", kind: "FREIGHT", basis: "ACTUAL", amount: 60, source: "remittance", reference: "remittance CRF1001" },
      { shipment_id: "s1", kind: "COD", basis: "ACTUAL", amount: 10, source: "remittance", reference: "remittance CRF1001" },
    ]);
    const repeated = parseRemittanceReport(PER_SHIPMENT, { ...guessRemittanceMapping(PER_SHIPMENT[0]!), totals_repeated: true });
    expect(repeated.remittances[0]!.items[0]!.charges).toBeNull();
  });
});
