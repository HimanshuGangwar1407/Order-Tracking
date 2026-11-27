import { describe, expect, it } from "vitest";
import { mapRawStatus } from "../../mapping";
import { NORMALIZED_STATUSES } from "../../types";
import { createMockAdapter, signMockWebhook, MOCK_SIGNATURE_HEADER } from "../adapter";
import { buildJourney, journeySoFar, MOCK_SCENARIOS, scenarioForAwb, type MockScenario } from "../journey";
import { mockMapping } from "../status-map";

const DISPATCH = "2026-11-01T06:00:00.000Z";
const FAR_FUTURE = new Date("2027-06-01T00:00:00Z");
const finalStatus = (awb: string, scenario: MockScenario, country = "IN", city = "Delhi") => {
  const events = buildJourney({ awb, dispatchedAt: DISPATCH, destination: { city, country }, scenario });
  return mapRawStatus(mockMapping, events.at(-1)!);
};

describe("mock mapping", () => {
  it("maps every code to a valid normalised status", () => {
    for (const status of Object.values(mockMapping.codes)) {
      expect(NORMALIZED_STATUSES).toContain(status);
    }
  });

  it("matches codes case-insensitively and leaves unknown codes unmapped", () => {
    expect(mapRawStatus(mockMapping, { rawCode: "dlv", rawStatus: "x" })).toBe("DELIVERED");
    expect(mapRawStatus(mockMapping, { rawCode: "NTF", rawStatus: "Notification sent" })).toBeNull();
  });

  it("falls back to text patterns", () => {
    expect(mapRawStatus(mockMapping, { rawStatus: "Shipment delayed - weather" })).toBe("DELAYED");
  });
});

describe("mock journeys", () => {
  it("is deterministic per AWB", () => {
    const input = { awb: "MCK000000123", dispatchedAt: DISPATCH, destination: { city: "Delhi", country: "IN" } };
    expect(buildJourney(input)).toEqual(buildJourney(input));
  });

  it("produces chronologically ordered events with locations", () => {
    for (const scenario of Object.keys(MOCK_SCENARIOS) as MockScenario[]) {
      for (const country of ["IN", "NL"]) {
        const city = country === "IN" ? "Chennai" : "Amsterdam";
        const events = buildJourney({ awb: `T-${scenario}`, dispatchedAt: DISPATCH, destination: { city, country }, scenario });
        const times = events.map((e) => Date.parse(e.occurredAt));
        expect([...times].sort((a, b) => a - b)).toEqual(times);
        expect(events.every((e) => e.location && e.lat !== null)).toBe(true);
      }
    }
  });

  it.each([
    ["DELIVERED", "DELIVERED"],
    ["NDR_THEN_DELIVERED", "DELIVERED"],
    ["DELAYED", "DELIVERED"],
    ["ON_HOLD", "DELIVERED"],
    ["RTO", "RTO_DELIVERED"],
    ["LOST", "LOST"],
    ["DAMAGED", "DAMAGED"],
    ["CANCELLED", "CANCELLED"],
    ["STUCK", "AT_HUB"],
  ] as const)("scenario %s ends in %s", (scenario, expected) => {
    expect(finalStatus("MCK1", scenario)).toBe(expected);
  });

  it("international journeys include customs and an unmapped notification", () => {
    const events = buildJourney({ awb: "MCK2", dispatchedAt: DISPATCH, destination: { city: "Berlin", country: "DE" }, scenario: "DELIVERED" });
    expect(events.some((e) => e.rawCode === "CUS")).toBe(true);
    expect(events.some((e) => mapRawStatus(mockMapping, e) === null)).toBe(true);
  });

  it("only reveals events that have happened", () => {
    const input = { awb: "MCK3", dispatchedAt: DISPATCH, destination: { city: "Delhi", country: "IN" }, scenario: "DELIVERED" as const };
    const all = buildJourney(input);
    const midpoint = new Date(Date.parse(all[3].occurredAt) + 1000);
    expect(journeySoFar(input, midpoint)).toHaveLength(4);
    expect(journeySoFar(input, FAR_FUTURE)).toHaveLength(all.length);
  });

  it("spreads scenarios across AWBs roughly by weight", () => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < 2000; i++) {
      const s = scenarioForAwb(`MCK${i}`);
      counts[s] = (counts[s] ?? 0) + 1;
    }
    expect(counts.DELIVERED / 2000).toBeGreaterThan(0.4);
    expect(counts.DELIVERED / 2000).toBeLessThan(0.6);
    expect(Object.keys(counts).length).toBe(Object.keys(MOCK_SCENARIOS).length);
  });
});

describe("mock adapter", () => {
  const adapter = createMockAdapter({ credentials: { webhookSecret: "s3cret" }, settings: {} }, { now: () => FAR_FUTURE });

  it("returns no events for an undispatched shipment", async () => {
    const result = await adapter.getTracking({ awb: "MCK9" });
    expect(result.events).toEqual([]);
  });

  it("returns tracking with an EDD", async () => {
    const result = await adapter.getTracking({ awb: "MCK9", dispatchedAt: DISPATCH, destination: { city: "Pune", country: "IN" } });
    expect(result.events.length).toBeGreaterThan(0);
    expect(result.edd).toBe("2026-11-05");
  });

  it("creates shipments with MCK AWBs", async () => {
    const result = await adapter.createShipment({
      orderNo: "SO-1",
      shipTo: { name: "A", address1: "x", city: "Delhi", postalCode: "110001", country: "IN" },
      parcel: { weightKg: 1 },
      declaredValue: 100,
      currency: "INR",
      paymentType: "PREPAID",
      items: [],
    });
    expect(result.awb).toMatch(/^MCK\d{9}$/);
  });

  it("produces a PDF label", async () => {
    const label = await adapter.getLabel("MCK1");
    expect(new TextDecoder().decode(label.data.slice(0, 8))).toBe("%PDF-1.4");
  });

  it("verifies webhook signatures", async () => {
    const rawBody = JSON.stringify({ awb: "MCK1", events: [] });
    const good = new Headers({ [MOCK_SIGNATURE_HEADER]: signMockWebhook(rawBody, "s3cret") });
    const bad = new Headers({ [MOCK_SIGNATURE_HEADER]: signMockWebhook(rawBody, "wrong") });
    expect(await adapter.verifyWebhook!({ headers: good, rawBody })).toBe(true);
    expect(await adapter.verifyWebhook!({ headers: bad, rawBody })).toBe(false);
    expect(await adapter.verifyWebhook!({ headers: new Headers(), rawBody })).toBe(false);
  });

  it("rejects malformed webhook bodies", async () => {
    await expect(adapter.parseWebhook!({ headers: new Headers(), rawBody: "{nope" })).rejects.toThrow(/Invalid JSON/);
    await expect(adapter.parseWebhook!({ headers: new Headers(), rawBody: "{}" })).rejects.toThrow(/awb/);
  });
});
