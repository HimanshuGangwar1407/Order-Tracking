import { describe, expect, it } from "vitest";
import { mockMapping } from "@/lib/couriers/mock/status-map";
import { buildJourney } from "@/lib/couriers/mock/journey";
import { normalizeEvents, eventDedupeHash } from "./normalize";
import { daysInTransit, deriveShipmentState, isDelayed, nextPollAt, type StateEvent } from "./state";

const fallback = { status: "CREATED" as const, statusAt: "2026-11-01T00:00:00Z", edd: "2026-11-05" };
const ev = (status: StateEvent["status"], occurred_at: string, location: string | null = "Hub"): StateEvent => ({
  status,
  occurred_at,
  location,
});

describe("normalizeEvents", () => {
  it("maps statuses, keeps raw data and drops duplicates", () => {
    const raw = { rawCode: "PKD", rawStatus: "Picked up", occurredAt: "2026-11-01T10:00:00+05:30", location: "Mumbai" };
    const out = normalizeEvents(mockMapping, [raw, { ...raw }, { rawStatus: "???", occurredAt: "bad-date" }], "POLL");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      status: "PICKED_UP",
      raw_code: "PKD",
      raw_status: "Picked up",
      occurred_at: "2026-11-01T04:30:00.000Z",
      source: "POLL",
    });
    expect(out[0].raw_payload).toEqual(raw);
  });

  it("stores unmapped statuses with a null status", () => {
    const [e] = normalizeEvents(mockMapping, [{ rawCode: "ZZZ", rawStatus: "Weird", occurredAt: "2026-11-01T00:00:00Z" }], "WEBHOOK");
    expect(e.status).toBeNull();
    expect(e.raw_status).toBe("Weird");
  });

  it("dedupes the same scan regardless of timestamp format or casing", () => {
    const a = eventDedupeHash({ rawCode: "HUB", rawStatus: "Arrived", occurredAt: "2026-11-01T10:00:00Z", location: "Delhi" });
    const b = eventDedupeHash({ rawCode: "HUB", rawStatus: "ARRIVED ", occurredAt: "2026-11-01T15:30:00+05:30", location: "delhi" });
    expect(a).toBe(b);
  });
});

describe("deriveShipmentState", () => {
  const now = new Date("2026-11-03T00:00:00Z");

  it("uses the latest event by time, not arrival order", () => {
    const state = deriveShipmentState(
      [ev("AT_HUB", "2026-11-02T00:00:00Z", "Delhi"), ev("PICKED_UP", "2026-11-01T00:00:00Z", "Mumbai")],
      fallback,
      now,
    );
    expect(state.current_status).toBe("AT_HUB");
    expect(state.last_location).toBe("Delhi");
    expect(state.last_event_at).toBe("2026-11-02T00:00:00Z");
  });

  it("ignores unmapped events for status but uses their location", () => {
    const state = deriveShipmentState(
      [ev("IN_TRANSIT", "2026-11-01T00:00:00Z", "A"), ev(null, "2026-11-02T00:00:00Z", "B")],
      fallback,
      now,
    );
    expect(state.current_status).toBe("IN_TRANSIT");
    expect(state.last_location).toBe("B");
  });

  it("keeps DELIVERED final despite stray later scans", () => {
    const state = deriveShipmentState(
      [ev("DELIVERED", "2026-11-02T00:00:00Z"), ev("IN_TRANSIT", "2026-11-02T05:00:00Z")],
      fallback,
      now,
    );
    expect(state.current_status).toBe("DELIVERED");
    expect(state.delivered_at).toBe("2026-11-02T00:00:00Z");
    expect(state.is_delayed).toBe(false);
  });

  it("lets a later scan override LOST", () => {
    const state = deriveShipmentState([ev("LOST", "2026-11-01T00:00:00Z"), ev("AT_HUB", "2026-11-02T00:00:00Z")], fallback, now);
    expect(state.current_status).toBe("AT_HUB");
  });

  it("counts failed delivery attempts", () => {
    const state = deriveShipmentState(
      [
        ev("DELIVERY_FAILED", "2026-11-01T00:00:00Z"),
        ev("OUT_FOR_DELIVERY", "2026-11-01T10:00:00Z"),
        ev("DELIVERY_FAILED", "2026-11-01T15:00:00Z"),
        ev("RTO_INITIATED", "2026-11-02T00:00:00Z"),
      ],
      fallback,
      now,
    );
    expect(state.attempt_count).toBe(2);
    expect(state.current_status).toBe("RTO_INITIATED");
  });

  it("breaks timestamp ties by lifecycle stage", () => {
    const t = "2026-11-02T00:00:00Z";
    const state = deriveShipmentState([ev("DELIVERED", t), ev("OUT_FOR_DELIVERY", t)], fallback, now);
    expect(state.current_status).toBe("DELIVERED");
  });

  it("keeps the fallback when there are no mapped events", () => {
    const state = deriveShipmentState([], fallback, now);
    expect(state.current_status).toBe("CREATED");
    expect(state.last_event_at).toBeNull();
  });

  it("derives the right final state for full mock journeys", () => {
    const journey = buildJourney({
      awb: "X",
      dispatchedAt: "2026-11-01T00:00:00Z",
      destination: { city: "Delhi", country: "IN" },
      scenario: "RTO",
    });
    const events = normalizeEvents(mockMapping, journey, "POLL");
    const state = deriveShipmentState(events, fallback, new Date("2026-12-01T00:00:00Z"));
    expect(state.current_status).toBe("RTO_DELIVERED");
    expect(state.attempt_count).toBe(2);
  });
});

describe("isDelayed", () => {
  const now = new Date("2026-11-10T00:00:00Z");
  it("flags undelivered shipments past EDD", () => {
    expect(isDelayed("IN_TRANSIT", null, "2026-11-05", now)).toBe(true);
    expect(isDelayed("IN_TRANSIT", null, "2026-11-10", now)).toBe(false);
  });
  it("flags late deliveries but not on-time ones", () => {
    expect(isDelayed("DELIVERED", "2026-11-06T01:00:00Z", "2026-11-05", now)).toBe(true);
    expect(isDelayed("DELIVERED", "2026-11-05T20:00:00Z", "2026-11-05", now)).toBe(false);
  });
  it("respects courier DELAYED and ignores closed returns/cancellations", () => {
    expect(isDelayed("DELAYED", null, null, now)).toBe(true);
    expect(isDelayed("CANCELLED", null, "2026-11-01", now)).toBe(false);
    expect(isDelayed("RTO_DELIVERED", null, "2026-11-01", now)).toBe(false);
  });
});

describe("daysInTransit / nextPollAt", () => {
  const now = new Date("2026-11-10T12:00:00Z");
  it("computes days in transit", () => {
    expect(daysInTransit(null, null, now)).toBeNull();
    expect(daysInTransit("2026-11-07T12:00:00Z", null, now)).toBe(3);
    expect(daysInTransit("2026-11-07T12:00:00Z", "2026-11-08T13:00:00Z", now)).toBe(1);
  });
  it("schedules polls by status and staleness", () => {
    expect(nextPollAt("DELIVERED", null, now)).toBeNull();
    expect(nextPollAt("OUT_FOR_DELIVERY", null, now)).toBe("2026-11-10T12:30:00.000Z");
    expect(nextPollAt("IN_TRANSIT", "2026-11-10T10:00:00Z", now)).toBe("2026-11-10T13:00:00.000Z");
    expect(nextPollAt("IN_TRANSIT", "2026-11-01T10:00:00Z", now)).toBe("2026-11-11T12:00:00.000Z");
  });
});
