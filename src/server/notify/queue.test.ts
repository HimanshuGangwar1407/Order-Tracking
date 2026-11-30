import { describe, expect, it } from "vitest";
import { eventsForChange } from "./queue";

const s = (status: string, delayed = false, attempts = 0) => ({ status, delayed, attempts });

describe("notification events from status changes", () => {
  it("dispatched when the courier picks the shipment up", () => {
    expect(eventsForChange(s("PICKUP_SCHEDULED"), s("PICKED_UP"))).toEqual(["DISPATCHED"]);
    expect(eventsForChange(s("CREATED"), s("IN_TRANSIT"))).toEqual(["DISPATCHED"]);
    expect(eventsForChange(s("IN_TRANSIT"), s("AT_HUB"))).toEqual([]);
  });

  it("out for delivery, delivered, RTO on the change only", () => {
    expect(eventsForChange(s("AT_HUB"), s("OUT_FOR_DELIVERY"))).toEqual(["OUT_FOR_DELIVERY"]);
    expect(eventsForChange(s("OUT_FOR_DELIVERY"), s("OUT_FOR_DELIVERY"))).toEqual([]);
    expect(eventsForChange(s("OUT_FOR_DELIVERY"), s("DELIVERED"))).toEqual(["DELIVERED"]);
    expect(eventsForChange(s("DELIVERY_FAILED", false, 3), s("RTO_INITIATED", false, 3))).toEqual(["RTO"]);
  });

  it("each failed attempt counts", () => {
    expect(eventsForChange(s("OUT_FOR_DELIVERY", false, 0), s("DELIVERY_FAILED", false, 1))).toEqual(["FAILED_ATTEMPT"]);
    expect(eventsForChange(s("DELIVERY_FAILED", false, 1), s("DELIVERY_FAILED", false, 2))).toEqual(["FAILED_ATTEMPT"]);
    expect(eventsForChange(s("DELIVERY_FAILED", false, 2), s("DELIVERY_FAILED", false, 2))).toEqual([]);
  });

  it("delayed once, when it becomes late", () => {
    expect(eventsForChange(s("IN_TRANSIT"), s("IN_TRANSIT", true))).toEqual(["DELAYED"]);
    expect(eventsForChange(s("IN_TRANSIT", true), s("AT_HUB", true))).toEqual([]);
    expect(eventsForChange(s("IN_TRANSIT"), s("DELAYED"))).toEqual(["DELAYED"]);
  });
});
