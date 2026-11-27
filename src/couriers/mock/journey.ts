import type { CourierTrackingEvent } from "../types";
import { createRng } from "./rng";
import {
  DOMESTIC_HUBS,
  EXPORT_GATEWAY,
  IMPORT_GATEWAYS,
  ORIGIN,
  resolvePlace,
  type Place,
} from "./network";

/**
 * Simulated shipment journeys for the mock courier.
 * A journey is fully determined by the AWB (seeded PRNG), the dispatch time and the destination,
 * so polling the same AWB repeatedly returns a consistent, growing history as time passes.
 */

export const MOCK_SCENARIOS = {
  DELIVERED: 50,
  DELAYED: 10,
  NDR_THEN_DELIVERED: 10,
  RTO: 8,
  STUCK: 5,
  ON_HOLD: 5,
  LOST: 3,
  DAMAGED: 2,
  CANCELLED: 2,
} as const;

export type MockScenario = keyof typeof MOCK_SCENARIOS;

const HOUR = 3_600_000;

export interface JourneyInput {
  awb: string;
  dispatchedAt: string;
  destination: { city: string; country: string };
  /** Force a scenario (tests, demo data). Defaults to one picked from the AWB. */
  scenario?: MockScenario;
}

export function scenarioForAwb(awb: string): MockScenario {
  return createRng(`${awb}:scenario`).weighted(MOCK_SCENARIOS);
}

/** Expected delivery date (YYYY-MM-DD) the mock courier promises at booking. */
export function mockEdd(dispatchedAt: string, country: string): string {
  const days = country === "IN" ? 4 : 7;
  const d = new Date(Date.parse(dispatchedAt) + days * 24 * HOUR);
  return d.toISOString().slice(0, 10);
}

export function buildJourney(input: JourneyInput): CourierTrackingEvent[] {
  const rng = createRng(input.awb);
  const scenario = input.scenario ?? scenarioForAwb(input.awb);
  const dest = resolvePlace(input.destination.city, input.destination.country);
  const domestic = dest.country === "IN";
  const dispatchMs = Date.parse(input.dispatchedAt);
  if (Number.isNaN(dispatchMs)) throw new Error(`Invalid dispatchedAt: ${input.dispatchedAt}`);

  const events: CourierTrackingEvent[] = [];
  let t = dispatchMs - rng.int(2, 6) * HOUR;

  let lastPlace: Place = ORIGIN;
  /** `place` null = "where the parcel last was" (e.g. departing / in transit / lost). */
  const add = (code: string, text: string, at: Place | null, minH: number, maxH: number) => {
    t += rng.int(minH * 60, maxH * 60) * 60_000;
    const place = at ?? lastPlace;
    lastPlace = place;
    const occurredAt = new Date(t).toISOString();
    const location = `${place.name}, ${place.country}`;
    events.push({
      rawCode: code,
      rawStatus: text,
      description: text,
      location,
      lat: place.lat,
      lng: place.lng,
      occurredAt,
      raw: { awb: input.awb, code, status: text, location, timestamp: occurredAt },
    });
  };

  // ---- booking & pickup
  add("BKD", "Shipment booked", ORIGIN, 0, 0);
  add("PUS", "Pickup scheduled", ORIGIN, 1, 3);
  if (scenario === "CANCELLED") {
    add("CAN", "Shipment cancelled by shipper", ORIGIN, 4, 20);
    return events;
  }
  t = Math.max(t, dispatchMs);
  add("PKD", "Picked up from shipper", ORIGIN, 0, 2);

  // ---- line haul
  const firstHub = DOMESTIC_HUBS[0];
  if (domestic) {
    add("ITR", `In transit to ${firstHub.name}`, ORIGIN, 2, 5);
    add("HUB", `Arrived at ${firstHub.name}`, firstHub, 3, 6);
    if (dest.name !== "Mumbai" && dest.name !== "Pune") {
      const mid = rng.pick(DOMESTIC_HUBS.slice(1));
      add("ITR", `Departed ${firstHub.name}`, firstHub, 4, 8);
      add("HUB", `Arrived at ${mid.name}`, mid, 10, 24);
    }
  } else {
    const gateway = IMPORT_GATEWAYS[dest.country] ?? { ...dest, name: `${dest.country} Gateway` };
    add("ITR", `In transit to ${EXPORT_GATEWAY.name}`, ORIGIN, 3, 6);
    add("HUB", `Arrived at ${EXPORT_GATEWAY.name}`, EXPORT_GATEWAY, 4, 8);
    add("CUS", "Export customs clearance completed", EXPORT_GATEWAY, 6, 12);
    add("ITR", "Departed origin country", EXPORT_GATEWAY, 6, 18);
    add("HUB", `Arrived at ${gateway.name}`, gateway, 10, 20);
    add("CUS", "Import customs clearance in progress", gateway, 4, 10);
    add("NTF", "Notification sent to consignee", gateway, 1, 3);
  }

  // ---- mid-journey problems
  if (scenario === "STUCK") return events; // no further scans
  if (scenario === "LOST") {
    add("LST", "Shipment reported lost in transit", null, 72, 120);
    return events;
  }
  if (scenario === "DELAYED") {
    add("DLY", "Shipment delayed due to operational constraints", null, 12, 30);
    t += rng.int(24, 48) * HOUR;
  }
  if (scenario === "ON_HOLD") {
    add("HLD", "On hold - address verification required", null, 4, 12);
    t += rng.int(18, 40) * HOUR;
  }

  // ---- destination leg
  add("ITR", `In transit to ${dest.name}`, null, 4, 12);
  add("HUB", `Arrived at ${dest.name} delivery centre`, dest, 6, 14);

  if (scenario === "DAMAGED") {
    add("DMG", "Shipment damaged in transit", dest, 6, 18);
    return events;
  }

  // ---- last mile
  if (scenario === "NDR_THEN_DELIVERED") {
    add("OFD", "Out for delivery", dest, 8, 14);
    add("UDL", "Delivery attempt failed - consignee not available", dest, 6, 9);
    add("OFD", "Out for delivery", dest, 15, 20);
    add("DLV", "Delivered to consignee", dest, 2, 6);
    return events;
  }
  if (scenario === "RTO") {
    add("OFD", "Out for delivery", dest, 8, 14);
    add("UDL", "Delivery attempt failed - customer refused delivery", dest, 4, 8);
    add("OFD", "Out for delivery", dest, 15, 20);
    add("UDL", "Delivery attempt failed - consignee not reachable", dest, 3, 7);
    add("RTI", "Return to origin initiated", dest, 12, 24);
    add("RTT", "RTO in transit to origin", dest, 12, 24);
    add("RTD", "Returned to origin", ORIGIN, domestic ? 48 : 96, domestic ? 96 : 168);
    return events;
  }

  add("OFD", "Out for delivery", dest, 8, 14);
  add("DLV", "Delivered to consignee", dest, 2, 6);
  return events;
}

/** Events that have "happened" by `now`. */
export function journeySoFar(input: JourneyInput, now: Date = new Date()): CourierTrackingEvent[] {
  const cutoff = now.getTime();
  return buildJourney(input).filter((e) => Date.parse(e.occurredAt) <= cutoff);
}
