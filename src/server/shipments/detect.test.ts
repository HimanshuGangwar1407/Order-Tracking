import { describe, expect, it } from "vitest";
import type { CarrierAdapter } from "@/lib/couriers/types";
import { detectCouriers, guessByFormat } from "./detect";

const COURIERS = [
  { id: "dl", code: "delhivery" },
  { id: "ek", code: "ekart" },
  { id: "sw", code: "shipway" },
];

function fakeAdapter(knows: (awb: string) => boolean, calls: string[], code: string): CarrierAdapter {
  return {
    getTracking: async ({ awb }: { awb: string }) => {
      calls.push(`${code}:${awb}`);
      if (!knows(awb)) throw new Error("not found");
      return { awb, events: [], raw: null };
    },
  } as unknown as CarrierAdapter;
}

describe("courier detection", () => {
  it("guesses from the AWB format", () => {
    expect(guessByFormat("FMPC0012345678")).toBe("ekart");
    expect(guessByFormat("1490012345678")).toBe("delhivery");
    expect(guessByFormat("SW77100001IN")).toBeNull();
  });

  it("asks the guessed courier first, then the others, and stops at the first that knows the AWB", async () => {
    const calls: string[] = [];
    const known: Record<string, string[]> = { delhivery: ["1490012345678"], ekart: ["FMPC0012345678"], shipway: ["SW1IN", "1490099999999"] };
    const result = await detectCouriers(["FMPC0012345678", "1490099999999", "SW1IN", "NOPE123"], COURIERS, (code) => fakeAdapter((a) => known[code]!.includes(a), calls, code));
    expect(Object.fromEntries(result)).toEqual({ FMPC0012345678: "ek", "1490099999999": "sw", SW1IN: "sw", NOPE123: null });
    expect(calls[0]).toBe("ekart:FMPC0012345678"); // guess first, found straight away
    expect(calls.slice(1, 4)).toEqual(["delhivery:1490099999999", "ekart:1490099999999", "shipway:1490099999999"]);
  });

  it("respects the probe limit", async () => {
    const calls: string[] = [];
    await detectCouriers(["A1111", "B2222"], COURIERS, (code) => fakeAdapter(() => false, calls, code), { maxProbes: 2 });
    expect(calls).toHaveLength(2);
  });
});
