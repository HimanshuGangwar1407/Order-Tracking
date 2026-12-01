import { describe, expect, it } from "vitest";
import { mapRawStatus } from "../../mapping";
import { CourierError, NORMALIZED_STATUSES } from "../../types";
import { normalizeEvents } from "@/server/tracking/normalize";
import { createShipwayAdapter, shipwayStatusLabel, shipwayTrackToEvents } from "../adapter";
import { SHIPWAY_NO_STATUS_CODES, SHIPWAY_STATUS_LABELS, shipwayStatusMap } from "../status-map";
import { trackResponseSchema } from "../types";

const BASE = "https://app.shipway.com";
const TOKEN = Buffer.from("someone@example.com:licence-key").toString("base64");
const CREDS = { apiToken: TOKEN, baseUrl: BASE, webhookSecret: "hook-secret-123" };

/** "Status_Tracking" example (tracking_history=1), verbatim from the docs (one AWB of five). */
const TRACK_WITH_HISTORY = [
  {
    awb: "SF2418719271SIW",
    tracking_details: {
      shipment_status: "PCAN",
      shipment_details: [
        {
          courier_id: "79681",
          courier_name: "Shipway Shadowfax (0.5kg)",
          order_id: "INVOICE_TEST",
          pickup_date: null,
          delivered_date: null,
          weight: "50",
          packages: 1,
          current_status: "Dispatched",
          delivered_to: "DEL_KirtiNagar_RTS",
          destination: "South Delhi",
          consignee_name: "Prakash Test",
          origin: "South West Delhi",
        },
      ],
      track_url: "https://storename.shipway.com/t/SF2418719271SIW",
      shipment_track_activities: [
        { date: "2025-11-13 07:48:01", activity: "Cancelled By Seller (Item cancelled by seller at DEL_KirtiNagar_RTS)", location: "DEL_KirtiNagar_RTS" },
        { date: "2025-11-12 16:49:33", activity: "Not Contactable (Seller not reachable)", location: "DEL_KirtiNagar_RTS" },
        { date: "2025-11-11 16:21:20", activity: "Item New at DEL_KirtiNagar_RTS", location: "DEL_KirtiNagar_RTS" },
      ],
    },
  },
];
/** "Sample Request" example (no history), verbatim; numeric AWB. */
const TRACK_NO_HISTORY = [
  {
    awb: 366193892564,
    tracking_details: {
      shipment_status: "SCH",
      shipment_details: [
        {
          courier_id: "19339",
          courier_name: "Shipway Amazon Shipping Surface (0.5kg)",
          order_id: "Sho1113T",
          pickup_date: null,
          delivered_date: null,
          weight: "10",
          packages: 1,
          current_status: "Exchange",
          delivered_to: null,
          destination: "Gurgaon",
          consignee_name: "Saksham Aggarwal",
          origin: "Gurugram",
        },
      ],
      track_url: "https://storename.shipway.com/t/366193892564",
    },
  },
];
/** "Invalid Data" example, verbatim (also what the live API returns for an unknown AWB). */
const NOT_FOUND = [{ awb: 366193892560, error: "AWB not found" }];

/** "Callback Response format (Webhooks)" example, verbatim. */
const WEBHOOK = {
  store_code: "1",
  awbno: "12345678901234",
  company_id: "99999",
  pod: "dummy_pod",
  pickupdate: "2025-01-01 10:00:00",
  expected_delivery_date: "2025-01-05",
  scans_current_status_time: "2025-01-04 15:00:00",
  scans_current_status: "Delivered to consignee",
  epod: "dummy_epod",
  carrier: "DummyCarrier",
  api_input: {
    awbno: "12345678901234",
    company_id: "99999",
    pickupdate: "2025-01-01 10:00:00",
    last_name: "Doe",
    webhook_sent_date: "2025-01-04 15:30:00",
    carrier_id: "99",
    callback_url: "https://dummywebhook.com/callback",
    country_code: "IN",
    carrier: "DummyCarrier",
    received_by: "John Doe",
    current_status_desc: "Delivered",
    scans: {
      "0": { location: "Dummy_Location_A", time: "2025-01-04 15:00:00", status: "Delivered to consignee" },
      "1": { location: "Dummy_Location_A", time: "2025-01-04 14:00:00", status: "Call placed to consignee" },
      "2": { location: "Dummy_Location_B", time: "2025-01-04 12:00:00", status: "Out for delivery" },
      "3": { location: "Dummy_Location_B", time: "2025-01-04 10:00:00", status: "Shipment Received at Facility" },
      "4": { location: "Dummy_Location_C", time: "2025-01-04 08:00:00", status: "Bag Received at Facility" },
    },
    phone: "9999999999",
    order_data: "dummy@domain.com",
    current_status: "DEL",
    from: "Dummy_Location_A",
    extra_fields: { dispatchCount: "1", StatusType: "DL", expected_delivery_date: "2025-01-05 23:59:59", ReferenceNo: "999999" },
    to: "Dummy_Location_B",
    status_time: "2025-01-04 15:00:00",
    order_id: "99999999",
    first_name: "John",
    tracking_url: "https://dummytracking.com/track/12345678901234",
    email: "dummy@domain.com",
  },
  current_status: "DEL",
  status_time: "2025-01-04 15:00:00",
  order_id: "99999999",
  reverse_tracking_number: "99999999999999",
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
const adapterWith = (handler: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(handler);
  return { adapter: createShipwayAdapter({ credentials: CREDS, settings: {} }, { fetch: f.fn }), calls: f.calls };
};

describe("Shipway status map", () => {
  it("maps every documented status code except the ones that carry no status", () => {
    for (const code of Object.keys(SHIPWAY_STATUS_LABELS)) {
      const mapped = mapRawStatus(shipwayStatusMap, { rawCode: code, rawStatus: SHIPWAY_STATUS_LABELS[code]! });
      if ((SHIPWAY_NO_STATUS_CODES as readonly string[]).includes(code)) expect(mapped, code).toBeNull();
      else expect(mapped, code).not.toBeNull();
    }
    for (const s of Object.values(shipwayStatusMap.codes)) expect(NORMALIZED_STATUSES).toContain(s);
  });

  it("covers the full documented list (getorders shipment_status + Tracking API extras)", () => {
    const documented = "DEL, INT, UND, RTO, RTD, CAN, SCH, ONH, OOD, NFI, NFIDS, RSCH, ROOP, RPKP, RDEL, RINT, RPSH, RCAN, RCLO, RSMD, PCAN, ROTH, RPF".split(", ");
    for (const code of [...documented, "PKF", "OFD"]) expect(SHIPWAY_STATUS_LABELS[code], code).toBeDefined();
  });

  it("maps the key journey codes as expected", () => {
    const m = (rawCode: string) => mapRawStatus(shipwayStatusMap, { rawCode, rawStatus: rawCode });
    expect(m("DEL")).toBe("DELIVERED");
    expect(m("UND")).toBe("DELIVERY_FAILED");
    expect(m("RTD")).toBe("RTO_DELIVERED");
    expect(m("RPKP")).toBe("PICKED_UP");
    expect(m("UNKNOWN_CODE")).toBeNull();
  });
});

describe("Shipway tracking", () => {
  it("calls the documented endpoint with Basic auth and history", async () => {
    const { adapter, calls } = adapterWith(() => json(TRACK_WITH_HISTORY));
    await adapter.getTracking({ awb: "SF2418719271SIW" });
    expect(calls[0]!.url).toBe(`${BASE}/api/tracking?awb_numbers=SF2418719271SIW&tracking_history=1`);
    expect(calls[0]!.headers.Authorization).toBe(`Basic ${TOKEN}`);
  });

  it("turns scan history into timeline events and the coded status into a mapped event", async () => {
    const { adapter } = adapterWith(() => json(TRACK_WITH_HISTORY));
    const result = await adapter.getTracking({ awb: "SF2418719271SIW" });
    expect(result.events).toHaveLength(4);
    const status = result.events.find((e) => e.rawCode === "PCAN")!;
    expect(status).toMatchObject({
      rawStatus: "Pickup Cancelled",
      location: "DEL_KirtiNagar_RTS",
      occurredAt: "2025-11-13T02:18:01.000Z", // newest scan, read as IST
      description: "via Shipway Shadowfax (0.5kg)",
    });
    expect(mapRawStatus(shipwayStatusMap, status)).toBe("CANCELLED");
    const scan = result.events.find((e) => e.rawStatus.startsWith("Item New"))!;
    expect(scan).toMatchObject({ rawCode: null, occurredAt: "2025-11-11T10:51:20.000Z" });
  });

  it("produces the same events on every poll, so they dedupe", async () => {
    const { adapter } = adapterWith(() => json(TRACK_WITH_HISTORY));
    const a = normalizeEvents(shipwayStatusMap, (await adapter.getTracking({ awb: "SF2418719271SIW" })).events, "POLL");
    const b = normalizeEvents(shipwayStatusMap, (await adapter.getTracking({ awb: "SF2418719271SIW" })).events, "POLL");
    expect(a.map((e) => e.dedupe_hash)).toEqual(b.map((e) => e.dedupe_hash));
  });

  it("accepts numeric AWBs and doesn't invent a time when Shipway gives none", async () => {
    const { adapter } = adapterWith(() => json(TRACK_NO_HISTORY));
    const result = await adapter.getTracking({ awb: "366193892564" });
    expect(result.events).toEqual([]);
  });

  it("dates the status by the delivered date when there is no history", () => {
    const [item] = trackResponseSchema.parse([
      { awb: "A1", tracking_details: { shipment_status: "DEL", shipment_details: [{ delivered_date: "2025-01-05" }] } },
    ]);
    expect(shipwayTrackToEvents(item!)).toMatchObject([{ rawCode: "DEL", occurredAt: "2025-01-04T18:30:00.000Z" }]);
  });

  it("reads the alternative documented `tracking_history` layout", () => {
    const [item] = trackResponseSchema.parse([
      {
        awb: "A2",
        tracking_details: {
          shipment_status: "INT",
          tracking_history: [{ status: "Reached hub", location: "Delhi", timestamp: "2025-01-02 09:00:00", remarks: "Bag in" }],
        },
      },
    ]);
    const events = shipwayTrackToEvents(item!);
    expect(events[0]).toMatchObject({ rawStatus: "Reached hub", description: "Bag in", location: "Delhi" });
    expect(events[1]).toMatchObject({ rawCode: "INT", occurredAt: "2025-01-02T03:30:00.000Z" });
  });

  it("reports an unknown AWB as a non-retryable not-found error", async () => {
    const { adapter } = adapterWith(() => json(NOT_FOUND));
    const error = await adapter.getTracking({ awb: "366193892560" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CourierError);
    expect((error as CourierError).message).toContain("AWB not found");
    expect((error as CourierError).options).toMatchObject({ retryable: false, status: 404 });
  });

  it("surfaces Shipway's 401 message for bad credentials", async () => {
    const { adapter } = adapterWith(() => json({ message: "Unauthorized", status: 401 }, 401));
    await expect(adapter.getTracking({ awb: "X" })).rejects.toThrow(/Unauthorized/);
  });
});

describe("Shipway webhook", () => {
  const url = (token?: string) => `https://example.com/api/webhooks/shipway${token ? `?token=${token}` : ""}`;

  it("verifies the token in the callback URL", async () => {
    const { adapter } = adapterWith(() => json({}));
    const req = (u?: string) => ({ headers: new Headers(), rawBody: "{}", url: u });
    expect(await adapter.verifyWebhook!(req(url("hook-secret-123")))).toBe(true);
    expect(await adapter.verifyWebhook!(req(url("wrong")))).toBe(false);
    expect(await adapter.verifyWebhook!(req(url()))).toBe(false);
    expect(await adapter.verifyWebhook!(req(undefined))).toBe(false);
  });

  it("rejects everything when no secret is configured", async () => {
    const adapter = createShipwayAdapter({ credentials: { apiToken: TOKEN, baseUrl: BASE }, settings: {} });
    expect(await adapter.verifyWebhook!({ headers: new Headers(), rawBody: "{}", url: url("anything") })).toBe(false);
  });

  it("parses the documented sample into scans plus the coded status", async () => {
    const { adapter } = adapterWith(() => json({}));
    const [update] = await adapter.parseWebhook!({ headers: new Headers(), rawBody: JSON.stringify(WEBHOOK) });
    expect(update!.awb).toBe("12345678901234");
    expect(update!.events).toHaveLength(6);
    const status = update!.events.find((e) => e.rawCode === "DEL")!;
    expect(status).toMatchObject({ rawStatus: "Delivered", occurredAt: "2025-01-04T09:30:00.000Z", location: "Dummy_Location_A" });
    expect(mapRawStatus(shipwayStatusMap, status)).toBe("DELIVERED");
  });

  it("rejects payloads that aren't Shipway's format", async () => {
    const { adapter } = adapterWith(() => json({}));
    await expect(adapter.parseWebhook!({ headers: new Headers(), rawBody: "{\"hello\":1}" })).rejects.toThrow(CourierError);
    await expect(adapter.parseWebhook!({ headers: new Headers(), rawBody: "not json" })).rejects.toThrow(/invalid JSON/);
  });
});

describe("Shipway test connection", () => {
  it("is OK when the pincode API answers, even with no carrier for the pincode", async () => {
    const { adapter, calls } = adapterWith(() => json({ success: 1, error: "", message: "No Carrier found for pincode serviceability" }));
    expect(await adapter.testConnection()).toEqual({ ok: true, message: "Shipway accepted the API token and answered." });
    expect(calls[0]!.url).toBe(`${BASE}/api/pincodeserviceable?pincode=110001`);
  });

  it("fails on a rejected token", async () => {
    const { adapter } = adapterWith(() => json({ message: "Unauthorized", status: 401 }, 401));
    const result = await adapter.testConnection();
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Unauthorized/);
    expect(result.message).not.toContain(TOKEN);
  });

  it("needs the token and base URL", () => {
    expect(() => createShipwayAdapter({ credentials: { baseUrl: BASE }, settings: {} })).toThrow(/SHIPWAY_API_TOKEN/);
  });
});

describe("Shipway Tracking API word statuses (seen on a live account)", () => {
  const cases: [string, string][] = [
    ["AWB ASSIGNED", "CREATED"],
    ["OUT FOR PICKUP", "PICKUP_SCHEDULED"],
    ["PICKUP EXCEPTION", "ON_HOLD"],
    ["PICKED UP", "PICKED_UP"],
    ["IN TRANSIT", "IN_TRANSIT"],
    ["OUT FOR DELIVERY", "OUT_FOR_DELIVERY"],
    ["UNDELIVERED", "DELIVERY_FAILED"],
    ["DELIVERED", "DELIVERED"],
    ["RTO IN TRANSIT", "RTO_INITIATED"],
    ["RTO DELIVERED", "RTO_DELIVERED"],
    ["CANCELED", "CANCELLED"],
  ];
  it.each(cases)("%s → %s", (rawCode, expected) => {
    expect(mapRawStatus(shipwayStatusMap, { rawCode, rawStatus: shipwayStatusLabel(rawCode, "Approved") })).toBe(expected);
  });

  it("labels word statuses readably and keeps documented labels for codes", () => {
    expect(shipwayStatusLabel("RTO IN TRANSIT", "Approved")).toBe("RTO In Transit");
    expect(shipwayStatusLabel("DELIVERED", "Approved")).toBe("Delivered");
    expect(shipwayStatusLabel("DEL", null)).toBe("Delivered");
  });

  it("a delivered response with word status gives the POD receiver and a DELIVERED event", async () => {
    const body = [{ awb: "W1", tracking_details: { shipment_status: "DELIVERED", shipment_details: [{ current_status: "Approved", delivered_to: "Front desk", delivered_date: "2026-11-28 14:05:00" }], shipment_track_activities: [] } }];
    const adapter = createShipwayAdapter({ credentials: { apiToken: "dGVzdDp0ZXN0", baseUrl: "https://shipway.test" }, settings: {} }, { fetch: (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch });
    const r = await adapter.getTracking({ awb: "W1" });
    expect(r.pod?.receiverName).toBe("Front desk");
    const last = r.events.at(-1)!;
    expect(mapRawStatus(shipwayStatusMap, last)).toBe("DELIVERED");
  });
});
