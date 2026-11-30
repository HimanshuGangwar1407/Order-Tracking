import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { mapRawStatus } from "../../mapping";
import { CourierError, NORMALIZED_STATUSES, type CreateShipmentInput } from "../../types";
import { normalizeEvents } from "@/server/tracking/normalize";
import { buildCreatePayload, createEkartAdapter, ekartTrackToEvents, msToIstDate } from "../adapter";
import { clearEkartTokenCache } from "../auth";
import { ekartStatusMap } from "../status-map";
import { trackResponseSchema } from "../types";

// ------------------------------------------------------------------ fixtures from docs/couriers/ekart/spec.yaml
const BASE = "https://app.elite.ekartlogistics.in";
const CREDS = { baseUrl: BASE, clientId: "EKART_TESTCLIENT", username: "api-user", password: "s3cret-pass" };

/** `track_obj` built from the spec's schema (the spec gives no literal example for this endpoint). */
const TRACK_SAMPLE = {
  _id: "500999A3408005",
  order_number: "41839",
  edd: 1657523187609, // 2022-07-11 IST
  track: {
    status: "Out for Delivery",
    ctime: 1657500000000,
    pickupTime: 1655980197000,
    desc: "Out for delivery",
    location: "Bangalore",
    attempts: 1,
    details: [
      { status: "Order Placed", ctime: 1655900000000, desc: "Shipment created", location: "" },
      { status: "Picked Up", ctime: 1655980197000, desc: "Picked up from seller", location: "Bangalore" },
      { status: "In Transit", ctime: 1656100000000, desc: "Reached hub", location: "Bangalore MH" },
      { status: "Undelivered", ctime: 1656200000000, desc: "Delivery attempted", location: "Bangalore", ndrStatus: "Customer Unavailable" },
      { status: "Out for Delivery", ctime: 1657500000000, desc: "Out for delivery", location: "Bangalore" },
    ],
  },
};

/** `track_updated` webhook body, verbatim from the spec. */
const WEBHOOK_TRACK_UPDATED = {
  ctime: 1657523187604,
  status: "Delivered",
  location: "",
  desc: "Delivered Successfully",
  attempts: "0",
  pickupTime: 1655980197000,
  wbn: "318019134877",
  id: "501346BN6838925",
  orderNumber: "41839",
  edd: 1657523187609,
};
/** `shipment_created` webhook body, verbatim from the spec (comments removed). */
const WEBHOOK_SHIPMENT_CREATED = { id: "509271DS0153341", wbn: "3496549343", vendor: "EKART", orderNumber: "RAZNE009", channelId: "66111e20da60dcb528a11cad" };
/** Create response, verbatim from the spec (comments removed). */
const CREATE_RESPONSE = {
  status: true,
  remark: "Successfully created shipment",
  tracking_id: "500999A3408005",
  vendor: "XYZ",
  barcodes: { wbn: "vendor_waybill_plain_text", order: "order_number", cod: "vendor_cod_waybill_plain_text" },
};
/** `error` schema shape (as returned live for an unknown id). */
const NOT_FOUND = {
  statusCode: 404,
  code: "01a22b37-9d3e-734e-b0e3-db1ac29f671b",
  message: "SWIFT_RESOURCE_NOT_FOUND_EXCEPTION",
  description: "Shipment not found for shipmentId or wbn: NOPE",
  severity: "ERROR",
};
const TOKEN = { access_token: "tok-abc", scope: "core:all", expires_in: 86400, token_type: "Bearer" };

// ------------------------------------------------------------------ fake fetch
interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}
type Handler = (call: Call) => Response;

function fakeFetch(handler: Handler) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fn, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const isLogin = (c: Call) => c.url.includes("/integrations/v2/auth/token/");

function adapterWith(handler: Handler, now?: () => number) {
  const f = fakeFetch(handler);
  return { adapter: createEkartAdapter({ credentials: CREDS, settings: {} }, { fetch: f.fn, now }), calls: f.calls };
}

beforeEach(() => clearEkartTokenCache());

// ------------------------------------------------------------------ status map
describe("Ekart status map", () => {
  const spec = readFileSync(join(process.cwd(), "docs/couriers/ekart/spec.yaml"), "utf8").replace(/\r\n/g, "\n");
  const enumBlock = /swift_status:[\s\S]*?enum:\n([\s\S]*?)\n {4}\S/.exec(spec)![1];
  const documented = enumBlock.split("\n").map((l) => l.replace(/^\s*-\s*/, "").trim()).filter(Boolean);

  it("maps every status listed in the spec (swift_status)", () => {
    expect(documented.length).toBe(24);
    for (const status of documented) {
      expect(mapRawStatus(ekartStatusMap, { rawStatus: status }), status).not.toBeNull();
    }
  });

  it("only maps to valid normalised statuses and is case-insensitive", () => {
    for (const s of Object.values(ekartStatusMap.codes)) expect(NORMALIZED_STATUSES).toContain(s);
    expect(mapRawStatus(ekartStatusMap, { rawStatus: "rto delivered" })).toBe("RTO_DELIVERED");
  });

  it("stores unknown statuses as unmapped instead of failing", () => {
    const rows = normalizeEvents(ekartStatusMap, [{ rawStatus: "Teleported", occurredAt: "2026-11-30T10:00:00Z", raw: { x: 1 } }], "POLL");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: null, raw_status: "Teleported", raw_payload: { x: 1 } });
  });
});

// ------------------------------------------------------------------ tracking
describe("Ekart tracking", () => {
  it("calls the open track API without credentials and maps every event", async () => {
    const { adapter, calls } = adapterWith(() => json(TRACK_SAMPLE));
    const result = await adapter.getTracking({ awb: "500999A3408005" });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/api/v1/track/500999A3408005`);
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(result.edd).toBe("2022-07-11");
    expect(result.events).toHaveLength(5);

    const ndr = result.events.find((e) => e.rawStatus === "Undelivered")!;
    expect(ndr.description).toBe("Delivery attempted · NDR: Customer Unavailable");
    expect(ndr.occurredAt).toBe(new Date(1656200000000).toISOString());
    const statuses = result.events.map((e) => mapRawStatus(ekartStatusMap, e));
    expect(statuses).toEqual(["CREATED", "PICKED_UP", "IN_TRANSIT", "DELIVERY_FAILED", "OUT_FOR_DELIVERY"]);
    // Full payload kept: the newest event carries the response summary.
    expect((result.events[4].raw as { response: { edd: number } }).response.edd).toBe(TRACK_SAMPLE.edd);
  });

  it("uses the latest track entry when details are missing", () => {
    const body = trackResponseSchema.parse({ _id: "X1", track: { status: "Picked Up", ctime: 1, desc: "ok" } });
    expect(ekartTrackToEvents(body)).toMatchObject([{ rawStatus: "Picked Up", description: "ok" }]);
  });

  it("turns Ekart error bodies into a clear, non-retryable error", async () => {
    const { adapter } = adapterWith(() => json(NOT_FOUND, 404));
    const err = await adapter.getTracking({ awb: "NOPE" }).catch((e) => e);
    expect(err).toBeInstanceOf(CourierError);
    expect(err.message).toContain("Shipment not found");
    expect(err.options).toMatchObject({ retryable: false, status: 404 });
  });

  it("converts EDD to the date in India", () => {
    expect(msToIstDate(Date.parse("2026-11-30T20:00:00Z"))).toBe("2026-12-01");
    expect(msToIstDate(null)).toBeNull();
  });
});

// ------------------------------------------------------------------ auth
describe("Ekart auth", () => {
  it("logs in once, caches the token and sends it as `<token_type> <access_token>`", async () => {
    const { adapter, calls } = adapterWith((c) => (isLogin(c) ? json(TOKEN) : json({ status: true, pincode: 110001, remark: "ok" })));
    expect(await adapter.testConnection()).toEqual({ ok: true, message: "Logged in to Ekart and the API answered." });
    await adapter.testConnection();

    const logins = calls.filter(isLogin);
    expect(logins).toHaveLength(1);
    expect(logins[0].url).toBe(`${BASE}/integrations/v2/auth/token/EKART_TESTCLIENT`);
    expect(logins[0].method).toBe("POST");
    expect(JSON.parse(logins[0].body!)).toEqual({ username: "api-user", password: "s3cret-pass" });
    const api = calls.filter((c) => !isLogin(c));
    expect(api.map((c) => c.headers.Authorization)).toEqual(["Bearer tok-abc", "Bearer tok-abc"]);
    expect(api[0].url).toBe(`${BASE}/api/v2/serviceability/110001`);
  });

  it("renews the token before it expires", async () => {
    let clock = 0;
    let n = 0;
    const { adapter, calls } = adapterWith(
      (c) => (isLogin(c) ? json({ ...TOKEN, access_token: `tok-${++n}`, expires_in: 3600 }) : json({ status: true, pincode: 1, remark: "" })),
      () => clock,
    );
    await adapter.testConnection();
    clock = 45 * 60_000; // 15 min left: still fine
    await adapter.testConnection();
    clock = 55 * 60_000; // inside the 10-minute refresh margin
    await adapter.testConnection();
    expect(calls.filter(isLogin)).toHaveLength(2);
    expect(calls.at(-1)!.headers.Authorization).toBe("Bearer tok-2");
  });

  it("logs in again once when a call returns 401", async () => {
    let n = 0;
    let rejectedOnce = false;
    const { adapter, calls } = adapterWith((c) => {
      if (isLogin(c)) return json({ ...TOKEN, access_token: `tok-${++n}` });
      if (!rejectedOnce) {
        rejectedOnce = true;
        return json({ message: "expired" }, 401);
      }
      return json({ status: true, pincode: 1, remark: "" });
    });
    expect((await adapter.testConnection()).ok).toBe(true);
    expect(calls.filter(isLogin)).toHaveLength(2);
  });

  it("reports a rejected login without leaking the password", async () => {
    const { adapter } = adapterWith(() => json({ message: "bad credentials" }, 401));
    const result = await adapter.testConnection();
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Ekart rejected the login");
    expect(result.message).not.toContain("s3cret-pass");
  });
});

// ------------------------------------------------------------------ create / cancel / label
const INPUT: CreateShipmentInput = {
  orderNo: "SO-1001",
  invoiceNo: "INV-77",
  shipTo: { name: "Asha Rao", phone: "+91 98765 43210", address1: "12 MG Road", address2: "Flat 4", city: "Bengaluru", state: "Karnataka", postalCode: "560001", country: "IN" },
  parcel: { weightKg: 1.25, lengthCm: 20, widthCm: 15, heightCm: 10.4 },
  declaredValue: 1180,
  currency: "INR",
  paymentType: "COD",
  codAmount: 1180,
  items: [{ sku: "BTL-1", name: "Steel Bottle", qty: 2 }],
};
const DEFAULTS = { seller_name: "Acme", seller_address: "1 Industrial Area, Mumbai", seller_gst_tin: "27ABCDE1234F1Z5", category_of_goods: "Kitchen", service: "SURFACE" };
const OPTIONS = { invoice_date: "2026-11-30", tax_value: 180, consignee_gst_amount: 0 };

describe("Ekart create shipment", () => {
  it("maps the shared input onto Ekart's shipment schema", () => {
    const payload = buildCreatePayload({ ...INPUT, courierOptions: OPTIONS }, DEFAULTS);
    expect(payload).toMatchObject({
      ...DEFAULTS,
      order_number: "SO-1001",
      invoice_number: "INV-77",
      consignee_name: "Asha Rao",
      consignee_alternate_phone: "9876543210",
      payment_mode: "COD",
      cod_amount: 1180,
      total_amount: 1180,
      tax_value: 180,
      taxable_amount: 1000,
      commodity_value: "1000",
      quantity: 2,
      products_desc: "Steel Bottle x2",
      weight: 1250,
      length: 20,
      width: 15,
      height: 10,
      drop_location: { name: "Asha Rao", address: "12 MG Road, Flat 4", city: "Bengaluru", state: "Karnataka", country: "India", phone: 9876543210, pin: 560001 },
    });
  });

  it("names missing Ekart-only fields instead of calling the API", async () => {
    const { adapter, calls } = adapterWith(() => json(CREATE_RESPONSE));
    const err = await adapter.createShipment(INPUT).catch((e) => e);
    expect(err).toBeInstanceOf(CourierError);
    for (const field of ["seller_name", "seller_gst_tin", "invoice_date", "tax_value", "consignee_gst_amount", "service"]) {
      expect(err.message).toContain(field);
    }
    expect(calls).toHaveLength(0);
  });

  it("creates with PUT and returns the Ekart tracking id", async () => {
    const f = fakeFetch((c) => (isLogin(c) ? json(TOKEN) : json(CREATE_RESPONSE)));
    const adapter = createEkartAdapter({ credentials: CREDS, settings: { create_defaults: DEFAULTS } }, { fetch: f.fn });
    const result = await adapter.createShipment({ ...INPUT, courierOptions: OPTIONS });
    expect(result.awb).toBe("500999A3408005");
    const create = f.calls.find((c) => c.url.endsWith("/api/v1/package/create"))!;
    expect(create.method).toBe("PUT");
    expect(create.headers.Authorization).toBe("Bearer tok-abc");
  });

  it("never retries create (a retry could create a duplicate shipment)", async () => {
    const f = fakeFetch((c) => (isLogin(c) ? json(TOKEN) : json({ message: "boom" }, 503)));
    const adapter = createEkartAdapter({ credentials: CREDS, settings: { create_defaults: DEFAULTS } }, { fetch: f.fn });
    await expect(adapter.createShipment({ ...INPUT, courierOptions: OPTIONS })).rejects.toThrow(/HTTP 503/);
    expect(f.calls.filter((c) => c.url.endsWith("/create"))).toHaveLength(1);
  });

  it("surfaces Ekart's remark when it refuses the shipment", async () => {
    const f = fakeFetch((c) => (isLogin(c) ? json(TOKEN) : json({ status: false, remark: "Pincode not serviceable", tracking_id: "" })));
    const adapter = createEkartAdapter({ credentials: CREDS, settings: { create_defaults: DEFAULTS } }, { fetch: f.fn });
    await expect(adapter.createShipment({ ...INPUT, courierOptions: OPTIONS })).rejects.toThrow("Pincode not serviceable");
  });
});

describe("Ekart cancel and label", () => {
  it("cancels with DELETE ?tracking_id= and checks the acknowledgement", async () => {
    const ack = (status: boolean) => json({ data: [{ status, remark: status ? "Cancelled" : "Already delivered", tracking_id: "T1" }] });
    let ok = true;
    const { adapter, calls } = adapterWith((c) => (isLogin(c) ? json(TOKEN) : ack(ok)));
    await adapter.cancelShipment("T1");
    const cancel = calls.find((c) => c.url.includes("/package/cancel"))!;
    expect(cancel).toMatchObject({ method: "DELETE", url: `${BASE}/api/v1/package/cancel?tracking_id=T1` });
    ok = false;
    await expect(adapter.cancelShipment("T1")).rejects.toThrow("Already delivered");
  });

  it("downloads the label PDF for one id", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.4 test");
    const { adapter, calls } = adapterWith((c) =>
      isLogin(c) ? json(TOKEN) : new Response(pdf, { status: 200, headers: { "content-type": "application/octet-stream" } }),
    );
    const label = await adapter.getLabel("T1");
    expect(label.contentType).toBe("application/pdf");
    expect(new TextDecoder().decode(label.data)).toBe("%PDF-1.4 test");
    const call = calls.find((c) => c.url.includes("/package/label"))!;
    expect(call).toMatchObject({ method: "POST", url: `${BASE}/api/v1/package/label?json_only=false` });
    expect(JSON.parse(call.body!)).toEqual({ ids: ["T1"] });
  });

  it("reports a JSON error instead of returning it as a label", async () => {
    const { adapter } = adapterWith((c) => (isLogin(c) ? json(TOKEN) : json(NOT_FOUND, 404)));
    await expect(adapter.getLabel("NOPE")).rejects.toThrow("Shipment not found");
  });

  it("has no proof-of-delivery API in the spec", async () => {
    const { adapter } = adapterWith(() => json({}));
    expect(adapter.capabilities.pod).toBe(false);
    await expect(adapter.getProofOfDelivery("T1")).rejects.toThrow(/not implemented/);
  });
});

// ------------------------------------------------------------------ webhooks
describe("Ekart webhooks", () => {
  const { adapter } = adapterWith(() => json({}));

  it("parses the documented track_updated body", async () => {
    const updates = await adapter.parseWebhook!({ headers: new Headers(), rawBody: JSON.stringify(WEBHOOK_TRACK_UPDATED) });
    expect(updates).toEqual([
      {
        awb: "501346BN6838925",
        events: [
          {
            rawStatus: "Delivered",
            rawCode: null,
            description: "Delivered Successfully",
            location: null,
            occurredAt: new Date(1657523187604).toISOString(),
            raw: WEBHOOK_TRACK_UPDATED,
          },
        ],
      },
    ]);
    expect(mapRawStatus(ekartStatusMap, updates[0].events[0])).toBe("DELIVERED");
  });

  it("ignores topics without a status (shipment_created)", async () => {
    expect(await adapter.parseWebhook!({ headers: new Headers(), rawBody: JSON.stringify(WEBHOOK_SHIPMENT_CREATED) })).toEqual([]);
  });

  it("rejects every webhook until Ekart's signature scheme is confirmed", async () => {
    expect(await adapter.verifyWebhook!({ headers: new Headers({ "x-anything": "sig" }), rawBody: "{}" })).toBe(false);
    expect(adapter.capabilities.webhooks).toBe(false);
  });
});
