import { describe, expect, it } from "vitest";
import { addressQuality, compareAddresses, normalise, pinMatchesState, similarity, type Address } from "./address";

const shopify: Address = { name: "Asha Rao", phone: "+91 98765 43210", line: "12, M.G. Rd, Near Metro", city: "Bengaluru", state: "Karnataka", pin: "560001" };

describe("address verification", () => {
  it("normalises case, punctuation and short forms; similarity ignores word order", () => {
    expect(normalise("12, M.G. Rd., Nr Metro")).toBe("12 m g road near metro");
    expect(similarity("12 MG Road Near Metro", "near metro, 12 mg rd")).toBe(1);
    expect(similarity("12 MG Road", "45 Park Street")).toBe(0);
  });

  it("Verified when everything matches after normalising", () => {
    const c = compareAddresses(shopify, { name: "asha rao", phone: "9876543210", line: "12 M G Road Near Metro", city: "BENGALURU", state: "KA", pin: "560001" });
    expect(c.status).toBe("VERIFIED");
    expect(c.problems).toEqual([]);
  });

  it("Minor difference: spelling / format only", () => {
    const c = compareAddresses(shopify, { name: "Asha R", phone: "09876543210", line: "12 MG Road", city: "Bangalore Urban", state: "Karnataka", pin: "560001" });
    expect(c.status).toBe("MINOR");
  });

  it("Mismatch: a different PIN, phone or city", () => {
    expect(compareAddresses(shopify, { ...shopify, pin: "560002" }).status).toBe("MISMATCH");
    expect(compareAddresses(shopify, { ...shopify, phone: "9123456789" }).status).toBe("MISMATCH");
    expect(compareAddresses(shopify, { ...shopify, city: "Mysuru", pin: "570001" }).status).toBe("MISMATCH");
    expect(compareAddresses(shopify, { ...shopify, city: "Mysuru", pin: null }).status).toBe("MISMATCH"); // PIN can't confirm the place
  });

  it("Missing data: no consignee, or no PIN to compare; hidden details (Shipway's xxxxxx) are listed but don't decide", () => {
    expect(compareAddresses(shopify, { name: null, phone: null, line: null, city: null, state: null, pin: null }).status).toBe("MISSING");
    expect(compareAddresses(shopify, { ...shopify, pin: null }).status).toBe("MISSING");
    const hidden = compareAddresses(shopify, { name: "xxxxxxxxx xxxxxxx", phone: "xxxxxxxxxx", line: "xxxxxxxxxxxxx", city: "Bengaluru", state: "Karnataka", pin: "560001" });
    expect(hidden.status).toBe("VERIFIED");
    expect(hidden.problems).toEqual(["Phone: not reported by the courier", "Name: not reported by the courier", "Address: not reported by the courier"]);
    expect(compareAddresses(shopify, { ...shopify, phone: "xxxxxxxxxx", pin: "560034" }).status).toBe("MISMATCH");
  });

  it("PIN code ↔ state by postal circle (shared circles allow both states)", () => {
    expect(pinMatchesState("560001", "Karnataka")).toBe(true);
    expect(pinMatchesState("560001", "Kerala")).toBe(false);
    expect(pinMatchesState("247661", "Uttarakhand")).toBe(true); // 24x: UP and Uttarakhand
    expect(pinMatchesState("247661", "UP")).toBe(true);
    expect(pinMatchesState("143116", "Punjab")).toBe(true);
    expect(pinMatchesState("12345", "Punjab")).toBeNull();
  });

  it("phone orders: address quality (valid PIN for the state, valid mobile, house / street present)", () => {
    expect(addressQuality({ name: "R", phone: "9876543210", line: "House 12, Gali 4, Ward 7", city: "Fazilka", state: "Punjab", pin: "152123" }).status).toBe("OK");
    const bad = addressQuality({ name: "R", phone: "12345", line: "Fazilka", city: "Fazilka", state: "Kerala", pin: "152123" });
    expect(bad.status).toBe("ISSUES");
    expect(bad.problems).toEqual(["PIN 152123 isn't in Kerala", "Phone is not a valid 10-digit Indian mobile number", "House / street details are missing"]);
    // The PIN directory (courier PIN lookup) checks the state; town names under one PIN vary, so not the city.
    expect(addressQuality({ name: "R", phone: "9876543210", line: "House 12 Main Road", city: "Ludhiana", state: "Haryana", pin: "152123" }, { city: "Fazilka", state: "Punjab" }).problems).toEqual(["PIN 152123 isn't in Haryana", "PIN 152123 is in Punjab, not Haryana"]);
    expect(addressQuality({ name: "R", phone: "9876543210", line: "Ward 4, Main Road", city: "Ram Sanehi Ghat", state: "Uttar Pradesh", pin: "225415" }, { city: "Dariyabad", state: "Uttar Pradesh" }).status).toBe("OK");
  });
});
