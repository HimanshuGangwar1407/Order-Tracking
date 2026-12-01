import { describe, expect, it } from "vitest";
import { findPlace, locateText } from "./places";

describe("locateText", () => {
  it("finds cities in courier hub names", () => {
    expect(locateText("Delhi_Airport_GW (Delhi)")?.city).toBe("Delhi");
    expect(locateText("BLR Hoskote Hub (Bangalore)")?.city).toBe("Bengaluru");
    expect(locateText("Chandigarh_Raiprkln_C (Chandigarh)")?.city).toBe("Chandigarh");
    expect(locateText("Gurgaon_Hub")?.city).toBe("Gurugram");
    expect(locateText("Out for delivery, Kochi")?.city).toBe("Kochi");
  });

  it("returns null for unknown places and doesn't match inside words", () => {
    expect(locateText("Somewhere Unknown")).toBeNull();
    expect(locateText(null)).toBeNull();
    expect(locateText("Punekar Stores")).toBeNull();
  });

  it("looks up places by city", () => {
    expect(findPlace("dubai")?.country).toBe("AE");
  });
});
