import { describe, expect, it } from "vitest";
import { guessBankMapping, matchBank, parseBankStatement } from "./bank";

const csv = (s: string) => s.trim().split("\n").map((l) => l.split(","));
// Sample statement layout (made-up values).
const STATEMENT = csv(`
Txn Date,Narration,Chq/Ref No,Withdrawal,Deposit
28/11/2026,NEFT-UTIB0001234-SHIPWAY TECHNOLOGIES,UTIB0001234,,1526.50
29/11/2026,NEFT CR HDFC0099 DELHIVERY LTD,,,7990
29/11/2026,UPI-RENT,,25000,
30/11/2026,IMPS 123 SOMEONE,123,,50
`);

describe("bank statement", () => {
  const mapping = guessBankMapping(STATEMENT[0]!);

  it("guesses columns and keeps credit lines only", () => {
    expect(mapping).toEqual({ date: "Txn Date", narration: "Narration", reference: "Chq/Ref No", credit: "Deposit" });
    const { lines } = parseBankStatement(STATEMENT, mapping);
    expect(lines.map((l) => [l.date, l.credit])).toEqual([["2026-11-28", 1526.5], ["2026-11-29", 7990], ["2026-11-30", 50]]);
  });

  it("matches remittances by UTR, flags amount differences, ignores short ids", () => {
    const { lines } = parseBankStatement(STATEMENT, mapping);
    const res = matchBank(
      [
        { id: "r1", utr: "UTIB0001234", net: 1526.5 },
        { id: "r2", utr: "HDFC0099", net: 8000 },
        { id: "r3", utr: "123", net: 50 }, // too short to match safely
        { id: "r4", utr: "NOPE999999", net: 10 },
        { id: "r5", utr: null, net: 10 },
      ],
      lines,
    );
    expect(res.matches).toEqual([
      { remittanceId: "r1", utr: "UTIB0001234", date: "2026-11-28", amount: 1526.5, reference: "UTIB0001234", amountDiffers: false },
      { remittanceId: "r2", utr: "HDFC0099", date: "2026-11-29", amount: 7990, reference: "", amountDiffers: true },
    ]);
    expect(res.unmatched).toBe(2);
  });

  it("needs a credit column and a narration or reference", () => {
    expect(parseBankStatement(STATEMENT, { date: "Txn Date" }).problems[0]).toMatch(/Map the credit amount/);
  });
});
