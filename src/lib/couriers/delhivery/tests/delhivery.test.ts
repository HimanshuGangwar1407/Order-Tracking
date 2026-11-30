import { describe, expect, it } from "vitest";
import { mapRawStatus } from "../../mapping";
import { CourierError, NORMALIZED_STATUSES } from "../../types";
import { createDelhiveryAdapter, findShipments, parseIndiaTime, shipmentToEvent } from "../adapter";
import { delhiveryStatusMap } from "../status-map";

const BASE = "https://track.delhivery.com";
const CREDS = { apiToken: "tok123", baseUrl: BASE, webhookSecret: "hook-secret-1" };

/** Push webhook sample, verbatim from the official docs (/reference/tracking-via-push-api-webhook-1). */
const PUSH_SAMPLE = {
  Shipment: {
    Status: {
      Status: "Manifested",
      StatusDateTime: "2019-01-09T17:10:42.767",
      StatusType: "UD",
      StatusLocation: "Chandigarh_Raiprkln_C (Chandigarh)",
      Instructions: "Manifest uploaded",
    },
    PickUpDate: "2019-01-09T17:10:42.543",
    NSLCode: "X-UCI",
    Sortcode: "IXC/MDP",
    ReferenceNo: "28",
    AWB: "XXXXXXXXXXXX",
  },
};
/** Error body returned live for an unknown AWB (HTTP 200). */
const NOT_FOUND = {
  Success: false,
  Error: "Data does not exists for provided Waybill(s)",
  rmk: "Some error has occurred. Please contact client.support@delhivery.com with error message- Data does not exists for provided Waybill(s)",
};

function fakeFetch(handler: (url: string, headers: Record<string, string>) => Response) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(input), headers });
    return handler(String(input), headers);
  }) as typeof fetch;
  return { fn, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Delhivery status map", () => {
  // Every StatusType/Status pair in the official docs (prepaid-and-cod-shipments, reverse-pickups).
  const DOCUMENTED = [
    "UD/Manifested", "UD/Not Picked", "UD/In Transit", "UD/Pending", "UD/Dispatched", "DL/Delivered",
    "RT/In Transit", "RT/Pending", "RT/Dispatched", "DL/RTO",
    "PP/Open", "PP/Scheduled", "PP/Dispatched", "PU/In Transit", "PU/Pending", "PU/Dispatched", "DL/DTO", "CN/Canceled", "CN/Closed",
  ];

  it("maps every documented status type + status", () => {
    for (const code of DOCUMENTED) {
      expect(mapRawStatus(delhiveryStatusMap, { rawCode: code, rawStatus: code.split("/")[1] }), code).not.toBeNull();
    }
    for (const s of Object.values(delhiveryStatusMap.codes)) expect(NORMALIZED_STATUSES).toContain(s);
  });

  it("uses the status type to tell forward from return (Pending ≠ Pending)", () => {
    expect(mapRawStatus(delhiveryStatusMap, { rawCode: "UD/Pending", rawStatus: "Pending" })).toBe("AT_HUB");
    expect(mapRawStatus(delhiveryStatusMap, { rawCode: "RT/Pending", rawStatus: "Pending" })).toBe("RTO_INITIATED");
    // A bare status without its type is ambiguous: stored unmapped.
    expect(mapRawStatus(delhiveryStatusMap, { rawStatus: "Pending" })).toBeNull();
  });
});

describe("Delhivery tracking", () => {
  it("reads the documented Shipment.Status, wherever the Shipment sits in the response", async () => {
    const wrapped = { SomeWrapper: [{ ...PUSH_SAMPLE, Shipment: { ...PUSH_SAMPLE.Shipment, AWB: "1234" } }] };
    const { fn, calls } = fakeFetch(() => json(wrapped));
    const adapter = createDelhiveryAdapter({ credentials: CREDS, settings: {} }, { fetch: fn });
    const result = await adapter.getTracking({ awb: "1234" });

    expect(calls[0].url).toBe(`${BASE}/api/v1/packages/json/?waybill=1234`);
    expect(calls[0].headers.Authorization).toBe("Token tok123");
    expect(result.events).toEqual([
      {
        rawStatus: "Manifested",
        rawCode: "UD/Manifested",
        description: "Manifest uploaded · NSL X-UCI",
        location: "Chandigarh_Raiprkln_C (Chandigarh)",
        occurredAt: "2019-01-09T11:40:42.767Z",
        raw: expect.objectContaining({ AWB: "1234", Sortcode: "IXC/MDP" }),
      },
    ]);
    expect(mapRawStatus(delhiveryStatusMap, result.events[0])).toBe("CREATED");
  });

  it("turns Delhivery's 200-with-error body into a not-found error", async () => {
    const { fn } = fakeFetch(() => json(NOT_FOUND));
    const adapter = createDelhiveryAdapter({ credentials: CREDS, settings: {} }, { fetch: fn });
    const err = await adapter.getTracking({ awb: "0000" }).catch((e) => e);
    expect(err).toBeInstanceOf(CourierError);
    expect(err.message).toContain("Data does not exists");
    expect(err.options.retryable).toBe(false);
  });

  it("refuses a response without a Shipment instead of guessing", async () => {
    const { fn } = fakeFetch(() => json({ Something: [] }));
    const adapter = createDelhiveryAdapter({ credentials: CREDS, settings: {} }, { fetch: fn });
    await expect(adapter.getTracking({ awb: "1" })).rejects.toThrow(/no Shipment; keys: Something/);
  });

  it("reads timezone-less times as India time", () => {
    expect(parseIndiaTime("2026-11-30T10:00:00")).toBe("2026-11-30T04:30:00.000Z");
    expect(parseIndiaTime("2026-11-30 10:00:00")).toBe("2026-11-30T04:30:00.000Z");
    expect(parseIndiaTime("2026-11-30T10:00:00Z")).toBe("2026-11-30T10:00:00.000Z");
  });

  it("finds nothing in unrelated JSON", () => {
    expect(findShipments({ a: { b: [1, 2, { c: null }] } })).toEqual([]);
    expect(shipmentToEvent(findShipments(PUSH_SAMPLE)[0]).rawCode).toBe("UD/Manifested");
  });
});

describe("Delhivery test connection and webhooks", () => {
  it("tests the token with a read-only pincode lookup", async () => {
    const { fn, calls } = fakeFetch(() => json({ delivery_codes: [{ postal_code: { pin: 110001 } }] }));
    const adapter = createDelhiveryAdapter({ credentials: CREDS, settings: {} }, { fetch: fn });
    expect(await adapter.testConnection()).toEqual({ ok: true, message: "Delhivery accepted the API token and answered." });
    expect(calls[0].url).toBe(`${BASE}/c/api/pin-codes/json/?filter_codes=110001`);
  });

  it("reports a rejected token", async () => {
    const { fn } = fakeFetch(() => json({ detail: "Login or API Key Required" }, 401));
    const adapter = createDelhiveryAdapter({ credentials: CREDS, settings: {} }, { fetch: fn });
    expect(await adapter.testConnection()).toEqual({ ok: false, message: "delhivery: HTTP 401: Login or API Key Required" });
  });

  it("accepts push updates only with the agreed bearer secret", async () => {
    const adapter = createDelhiveryAdapter({ credentials: CREDS, settings: {} });
    const body = JSON.stringify(PUSH_SAMPLE);
    expect(await adapter.verifyWebhook!({ headers: new Headers({ authorization: "Bearer hook-secret-1" }), rawBody: body })).toBe(true);
    expect(await adapter.verifyWebhook!({ headers: new Headers({ authorization: "Bearer wrong" }), rawBody: body })).toBe(false);
    expect(await adapter.verifyWebhook!({ headers: new Headers(), rawBody: body })).toBe(false);
    const noSecret = createDelhiveryAdapter({ credentials: { apiToken: "t", baseUrl: BASE }, settings: {} });
    expect(await noSecret.verifyWebhook!({ headers: new Headers({ authorization: "Bearer " }), rawBody: body })).toBe(false);
  });

  it("parses the documented push payload", async () => {
    const adapter = createDelhiveryAdapter({ credentials: CREDS, settings: {} });
    const updates = await adapter.parseWebhook!({ headers: new Headers(), rawBody: JSON.stringify(PUSH_SAMPLE) });
    expect(updates).toHaveLength(1);
    expect(updates[0].awb).toBe("XXXXXXXXXXXX");
    expect(updates[0].events[0]).toMatchObject({ rawStatus: "Manifested", rawCode: "UD/Manifested" });
  });

  it("books and cancels, but has no label or POD API (the app label is used)", async () => {
    const adapter = createDelhiveryAdapter({ credentials: CREDS, settings: {} });
    expect(adapter.capabilities).toMatchObject({ createShipment: true, cancel: true, label: false, pod: false });
    await expect(adapter.getLabel("1")).rejects.toThrow(/not implemented/);
  });
});
