import { describe, expect, it } from "vitest";
import { carriedBy, carrierBrand, carrierLabel, carrierNamePattern, sameCarrier } from "./carrier";

describe("carrierBrand", () => {
  it("strips the service and weight from Shipway carrier names", () => {
    expect(carrierBrand("Delhivery Surface (2kg)")).toBe("Delhivery");
    expect(carrierBrand("Delhivery Surface (20kg)")).toBe("Delhivery");
    expect(carrierBrand("Delhivery")).toBe("Delhivery");
    expect(carrierBrand("Amazon Surface")).toBe("Amazon");
    expect(carrierBrand("Xpressbees Surface")).toBe("Xpressbees");
    expect(carrierBrand("Xpressbees Express")).toBe("Xpressbees");
    expect(carrierBrand("Ekart Surface")).toBe("Ekart");
    expect(carrierBrand("ecom express surface")).toBe("Ecom Express");
    expect(carrierBrand("BlueDart Air")).toBe("Blue Dart");
  });

  it("keeps unknown brands, without the suffix", () => {
    expect(carrierBrand("Trackon Surface 1kg")).toBe("Trackon");
    expect(carrierBrand("newco 0.5 KG")).toBe("Newco");
    expect(carrierBrand("Some Courier")).toBe("Some Courier");
  });

  it("is null without a name", () => {
    expect(carrierBrand(null)).toBeNull();
    expect(carrierBrand("  ")).toBeNull();
  });
});

describe("carriedBy / carrierLabel", () => {
  it("uses the carrier, else the courier", () => {
    expect(carriedBy("Delhivery Surface (2kg)", "Shipway")).toBe("Delhivery");
    expect(carriedBy(null, "Ekart")).toBe("Ekart");
    expect(carriedBy(null, null)).toBeNull();
  });

  it("says which aggregator it was booked through", () => {
    expect(carrierLabel("Delhivery Surface (2kg)", "Shipway")).toBe("Delhivery (via Shipway)");
    expect(carrierLabel("Ekart Surface", "Ekart")).toBe("Ekart");
    expect(carrierLabel(null, "Delhivery")).toBe("Delhivery");
    expect(carrierLabel(null, null)).toBe("—");
  });

  it("compares brands loosely", () => {
    expect(sameCarrier("Blue Dart", "bluedart")).toBe(true);
    expect(sameCarrier("Delhivery", "Ekart")).toBe(false);
    expect(sameCarrier(null, null)).toBe(false);
  });
});

describe("carrierNamePattern", () => {
  it("quotes a prefix pattern and drops PostgREST syntax", () => {
    expect(carrierNamePattern("Delhivery")).toBe('"Delhivery*"');
    expect(carrierNamePattern("Ecom Express")).toBe('"Ecom Express*"');
    expect(carrierNamePattern('a,b)"(')).toBe('"ab*"');
    expect(carrierNamePattern("),")).toBeNull();
  });
});
