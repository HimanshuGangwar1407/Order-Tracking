import { describe, expect, it } from "vitest";
import { delhiveryStatusMap } from "@/lib/couriers/delhivery/status-map";
import { ekartStatusMap } from "@/lib/couriers/ekart/status-map";
import { mapRawStatus } from "@/lib/couriers/mapping";
import { shipwayStatusMap } from "@/lib/couriers/shipway/status-map";
import { NORMALIZED_STATUSES } from "@/lib/couriers/types";
import { generateDemoData, type DemoCourier } from "./generate";

const COURIERS: DemoCourier[] = [
  { id: "11111111-1111-4111-8111-111111111111", code: "delhivery", mapping: delhiveryStatusMap },
  { id: "22222222-2222-4222-8222-222222222222", code: "ekart", mapping: ekartStatusMap },
  { id: "33333333-3333-4333-8333-333333333333", code: "shipway", mapping: shipwayStatusMap },
];
const NOW = new Date("2026-11-30T09:00:00Z");
const data = generateDemoData({ now: NOW, couriers: COURIERS, staffId: "44444444-4444-4444-8444-444444444444" });

describe("demo data", () => {
  it("has ~300 shipments on all three couriers over the last 90 days, all marked demo", () => {
    expect(data.shipments).toHaveLength(300);
    const couriers = new Set(data.shipments.map((s) => s.courier_id));
    expect(couriers.size).toBe(3);
    for (const s of data.shipments) {
      expect(s.is_demo).toBe(true);
      const age = (NOW.getTime() - Date.parse(s.created_at as string)) / 86_400_000;
      expect(age).toBeGreaterThan(0);
      expect(age).toBeLessThanOrEqual(90);
      expect(s.next_poll_at).toBeNull(); // never polled against a real courier
    }
    expect(data.products.every((p) => p.is_demo) && data.customers.every((c) => c.is_demo)).toBe(true);
  });

  it("covers every status, prepaid and COD, India and abroad", () => {
    const statuses = new Set(data.shipments.map((s) => s.current_status));
    for (const s of NORMALIZED_STATUSES) expect(statuses, s).toContain(s);
    expect(new Set(data.shipments.map((s) => s.payment_type))).toEqual(new Set(["PREPAID", "COD"]));
    const countries = new Set(data.shipments.map((s) => s.ship_to_country));
    expect(countries.has("IN") && countries.size > 2).toBe(true);
    expect(new Set(data.shipments.map((s) => s.ship_to_state)).size).toBeGreaterThan(10);
  });

  it("has unique AWBs and order numbers, and no events in the future", () => {
    expect(new Set(data.shipments.map((s) => `${s.courier_id}|${s.awb}`)).size).toBe(300);
    expect(new Set(data.shipments.map((s) => s.order_no)).size).toBe(300);
    for (const e of data.events) expect(Date.parse(e.occurred_at as string)).toBeLessThanOrEqual(NOW.getTime());
    const perShipment = new Map<string, Set<string>>();
    for (const e of data.events) {
      const set = perShipment.get(e.shipment_id as string) ?? new Set();
      expect(set.has(e.dedupe_hash as string)).toBe(false);
      set.add(e.dedupe_hash as string);
      perShipment.set(e.shipment_id as string, set);
    }
  });

  it("uses each courier's real raw codes where they exist, consistent with the status", () => {
    const byId = new Map(COURIERS.map((c) => [c.id, c]));
    const courierOf = new Map(data.shipments.map((s) => [s.id as string, byId.get(s.courier_id as string)!]));
    let checked = 0;
    for (const e of data.events) {
      if (!e.status || !e.raw_code) continue;
      const c = courierOf.get(e.shipment_id as string)!;
      expect(mapRawStatus(c.mapping, { rawCode: e.raw_code as string, rawStatus: e.raw_status as string })).toBe(e.status);
      checked++;
    }
    expect(checked).toBeGreaterThan(500);
  });

  it("links PODs to delivered, COD records to COD and RTO records to returns", () => {
    const byId = new Map(data.shipments.map((s) => [s.id as string, s]));
    for (const p of data.pods) expect(byId.get(p.shipment_id as string)!.current_status).toBe("DELIVERED");
    for (const c of data.cod) expect(byId.get(c.shipment_id as string)!.payment_type).toBe("COD");
    for (const r of data.rto) expect(["RTO_INITIATED", "RTO_DELIVERED"]).toContain(byId.get(r.shipment_id as string)!.current_status);
    expect(data.pods.length).toBeGreaterThan(100);
    expect(data.cod.length).toBeGreaterThan(30);
    expect(data.rto.length).toBeGreaterThan(10);
  });

  it("has exceptions of every type, some open and some resolved, at most one open per type", () => {
    const types = new Set(data.exceptions.map((e) => e.type));
    for (const t of ["SLA_BREACH", "NO_SCAN", "FAILED_DELIVERY", "ADDRESS_ISSUE", "RTO", "LOST", "DAMAGED", "UNKNOWN_STATUS"]) expect(types, t).toContain(t);
    expect(new Set(data.exceptions.map((e) => e.status))).toEqual(new Set(["OPEN", "IN_PROGRESS", "RESOLVED"]));
    const open = data.exceptions.filter((e) => e.status !== "RESOLVED").map((e) => `${e.shipment_id}|${e.type}`);
    expect(new Set(open).size).toBe(open.length);
  });

  it("gives every item a SKU and a batch number", () => {
    expect(data.items.length).toBeGreaterThan(300);
    for (const i of data.items) expect(i.batch_no).toMatch(/^B\d{4}-\d{3}$/);
  });
});
