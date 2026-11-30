import { describe, expect, it } from "vitest";
import { autoResolution, evaluateShipment, slaDaysFor, type ScanShipment } from "./engine";

const NOW = new Date("2026-11-30T12:00:00Z");
const base: ScanShipment = {
  id: "s1",
  courier_id: "c1",
  current_status: "IN_TRANSIT",
  dispatched_at: "2026-11-28T06:00:00Z",
  created_at: "2026-11-28T04:00:00Z",
  last_event_at: "2026-11-30T06:00:00Z",
  edd: "2026-12-02",
  is_delayed: false,
  ship_to_state: "Kerala",
  ship_to_country: "IN",
  latest_text: "Arrived at hub",
  unmapped_recent: 0,
};
const ctx = { now: NOW, noScanHours: 48, slaDays: 5 };
const types = (s: Partial<ScanShipment>, c = ctx) => evaluateShipment({ ...base, ...s }, c).map((f) => f.type);

describe("exception rules", () => {
  it("raises nothing for a healthy shipment", () => {
    expect(types({})).toEqual([]);
  });

  it("flags an SLA breach once the transit days are used up", () => {
    expect(types({ dispatched_at: "2026-11-20T06:00:00Z" })).toContain("SLA_BREACH");
    expect(types({ is_delayed: true })).toContain("SLA_BREACH");
    expect(types({ dispatched_at: "2026-11-20T06:00:00Z", current_status: "DELIVERED" })).not.toContain("SLA_BREACH");
  });

  it("flags no scan for longer than the threshold, only while moving", () => {
    expect(types({ last_event_at: "2026-11-27T12:00:00Z" })).toContain("NO_SCAN");
    expect(types({ last_event_at: "2026-11-27T12:00:00Z" }, { ...ctx, noScanHours: 96 })).not.toContain("NO_SCAN");
    expect(types({ last_event_at: "2026-11-01T12:00:00Z", current_status: "CREATED" })).not.toContain("NO_SCAN");
  });

  it("flags failed delivery, address problems, RTO, lost, damaged and unknown statuses", () => {
    expect(types({ current_status: "DELIVERY_FAILED", latest_text: "Consignee not available" })).toEqual(["FAILED_DELIVERY"]);
    expect(types({ current_status: "DELIVERY_FAILED", latest_text: "Address incomplete / not found" })).toEqual(["FAILED_DELIVERY", "ADDRESS_ISSUE"]);
    expect(types({ current_status: "ON_HOLD", latest_text: "Held: wrong pin code" })).toEqual(["ADDRESS_ISSUE"]);
    expect(types({ current_status: "RTO_INITIATED" })).toEqual(["RTO"]);
    expect(types({ current_status: "LOST" })).toEqual(["LOST"]);
    expect(types({ current_status: "DAMAGED" })).toEqual(["DAMAGED"]);
    expect(types({ unmapped_recent: 2 })).toEqual(["UNKNOWN_STATUS"]);
  });
});

describe("SLA rules", () => {
  const rules = [
    { courier_id: null, country: "IN", state: null, max_transit_days: 6 },
    { courier_id: null, country: null, state: "Kerala", max_transit_days: 7 },
    { courier_id: "c1", country: null, state: null, max_transit_days: 4 },
    { courier_id: "c1", country: null, state: "Kerala", max_transit_days: 3 },
    { courier_id: null, country: "AE", state: null, max_transit_days: 9 },
  ];
  it("uses the most specific matching rule", () => {
    expect(slaDaysFor(rules, 5, { courierId: "c1", state: "Kerala", country: "IN" })).toBe(3);
    expect(slaDaysFor(rules, 5, { courierId: "c1", state: "Goa", country: "IN" })).toBe(4);
    expect(slaDaysFor(rules, 5, { courierId: "c2", state: "kerala", country: "IN" })).toBe(7);
    expect(slaDaysFor(rules, 5, { courierId: "c2", state: "Goa", country: "IN" })).toBe(6);
    expect(slaDaysFor(rules, 5, { courierId: "c2", state: null, country: "US" })).toBe(5);
  });
});

describe("auto-resolution", () => {
  it("closes recoverable exceptions once the shipment recovers", () => {
    expect(autoResolution("NO_SCAN", "IN_TRANSIT", new Set())).toBe("New scan received");
    expect(autoResolution("SLA_BREACH", "DELIVERED", new Set())).toBe("Delivered");
    expect(autoResolution("FAILED_DELIVERY", "OUT_FOR_DELIVERY", new Set())).toBe("Delivery back on track");
    expect(autoResolution("RTO", "RTO_DELIVERED", new Set())).toBe("Returned to the warehouse");
  });
  it("keeps exceptions that still apply or need a person", () => {
    expect(autoResolution("NO_SCAN", "IN_TRANSIT", new Set(["NO_SCAN"]))).toBeNull();
    expect(autoResolution("SLA_BREACH", "IN_TRANSIT", new Set())).toBeNull();
    expect(autoResolution("LOST", "LOST", new Set())).toBeNull();
    expect(autoResolution("UNKNOWN_STATUS", "DELIVERED", new Set())).toBeNull();
  });
});
