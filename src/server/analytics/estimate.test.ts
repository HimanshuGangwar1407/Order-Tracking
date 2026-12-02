import { describe, expect, it } from "vitest";
import type { RateQuote } from "@/lib/couriers/types";
import { estimateLines, pickQuote } from "./estimate";

const q = (service: string, amount: number, extra: Partial<RateQuote> = {}): RateQuote => ({ service, amount, currency: "INR", ...extra });
const QUOTES = [q("Ekart Surface (2 kg)", 110, { breakdown: { freight: 87.5, cod: 22.5 }, rtoAmount: 52.5 }), q("Ekart Surface (1 kg)", 125), q("Amazon Surface (0.5kg)", 113), q("Delhivery Surface (2kg)", 128)];

describe("which quote a shipment had", () => {
  it("aggregator: the carrier it actually used, else the cheapest of that carrier family", () => {
    expect(pickQuote(QUOTES, "Shipway Ekart Surface (2 kg)", true)!.amount).toBe(110);
    expect(pickQuote(QUOTES, "Shipway Ekart Surface (5kg)", true)!.amount).toBe(110); // family match: cheapest Ekart
    expect(pickQuote(QUOTES, "Shipway Xpressbees 2kg", true)).toBeNull(); // nothing comparable
    expect(pickQuote(QUOTES, null, true)).toBeNull();
  });
  it("direct courier: its cheapest quote", () => {
    expect(pickQuote(QUOTES, null, false)!.amount).toBe(110);
    expect(pickQuote([], "x", false)).toBeNull();
  });
});

describe("estimated charge lines", () => {
  it("breakdown → lines; RTO added for returned parcels", () => {
    expect(estimateLines("s1", QUOTES[0]!, { rto: true, source: "rate_api" }).map((l) => [l.kind, l.amount, l.basis])).toEqual([
      ["FREIGHT", 87.5, "ESTIMATED"],
      ["COD", 22.5, "ESTIMATED"],
      ["RTO", 52.5, "ESTIMATED"],
    ]);
    expect(estimateLines("s1", QUOTES[2]!, { rto: false, source: "rate_card" })).toEqual([expect.objectContaining({ kind: "FREIGHT", amount: 113, source: "rate_card" })]);
  });
});
