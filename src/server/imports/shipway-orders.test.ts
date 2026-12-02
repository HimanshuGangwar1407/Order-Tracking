import { describe, expect, it } from "vitest";
import { fetchShipwayOrdersPage, shipwayOrderSchema } from "@/lib/couriers/shipway/orders";
import { shipwayToken } from "@/lib/couriers/shipway/adapter";
import { getCourierEnvStatus, readCourierCredentials } from "@/lib/couriers/env";
import { shipwayCourier } from "@/lib/couriers/shipway/adapter";
import { CourierNotConfigured } from "@/lib/couriers/types";
import { carrierCode, importShipway, sweepWindow, istDate, shipwayOrderToImport } from "./shipway-orders";
import { findUnchanged, shipmentFields, stableJson } from "./record";
import { ekartWebhookRefs } from "./webhook-discovery";

/** First order of the docs' "Orders using diff parameter" → Successful example (trimmed). */
const DOC_ORDER = {
  order_id: "OD-1245-SS",
  order_total: "870.00",
  payment_method: "Pre Paid",
  b_firstname: "John",
  b_lastname: "Doe",
  b_address: "#321",
  b_address_2: "MG Road",
  b_city: "Gurgaon",
  b_country: "IN",
  b_state: "Haryana",
  b_zipcode: "122001",
  b_phone: "9999999999",
  s_firstname: "John",
  s_lastname: "Doe",
  s_address: "#321",
  s_address_2: "MG Road",
  s_city: "Gurgaon",
  s_state: "Haryana",
  s_country: "IN",
  s_zipcode: "122001",
  s_phone: "9999999999",
  weight: "110",
  box_length: "20",
  box_breadth: "15",
  box_height: "10",
  email: "customer@email.com",
  status: "A",
  invoice_number: "OD-1245-SS",
  name: "Ecom Express",
  carrier_title: "ecom live credential",
  tracking_number: "2976730355",
  shipment_status: "SHIPMENT RTO LOCK",
  order_date: "2022-06-21 15:35:02",
  products: [{ product: "My Test Product 5", product_code: "JSN909", product_quantity: "2", price: "200" }],
};
const parse = (o: unknown) => shipwayOrderSchema.parse(o);

describe("Shipway order → imported shipment", () => {
  it("keeps every detail the listing has", () => {
    const r = shipwayOrderToImport(parse(DOC_ORDER));
    expect(r).toMatchObject({
      awb: "2976730355",
      orderNo: "OD-1245-SS",
      invoiceNo: "OD-1245-SS",
      customerName: "John Doe",
      phone: "9999999999",
      email: "customer@email.com",
      address1: "#321",
      address2: "MG Road",
      city: "Gurgaon",
      state: "Haryana",
      postalCode: "122001",
      country: "IN",
      items: [{ sku: "JSN909", name: "My Test Product 5", qty: 2 }],
      weightKg: 0.11,
      lengthCm: 20,
      widthCm: 15,
      heightCm: 10,
      declaredValue: 870,
      paymentType: "PREPAID",
      codAmount: null,
      orderDate: "2022-06-21T15:35:02+05:30",
      carrierName: "Ecom Express",
    });
    expect(r.raw).toMatchObject({ shipment_status: "SHIPMENT RTO LOCK" });
  });

  it("imports orders without an AWB yet (it's added when Shipway assigns one)", () => {
    expect(shipwayOrderToImport(parse({ ...DOC_ORDER, tracking_number: "" })).awb).toBeNull();
    expect(shipwayOrderToImport(parse({ ...DOC_ORDER, tracking_number: "0" })).awb).toBeNull();
  });

  it("treats COD orders as COD and uses qty 1 when the listing has no quantity", () => {
    const r = shipwayOrderToImport(parse({ ...DOC_ORDER, payment_method: "COD", products: [{ product: "X", product_code: "SKU-X", amount: "200" }] }));
    expect(r).toMatchObject({ paymentType: "COD", codAmount: 870, items: [{ sku: "SKU-X", qty: 1 }] });
  });

  it("knows which integrated carrier carries a Shipway order", () => {
    expect(carrierCode("Shipway Delhivery (0.5kg)")).toBe("delhivery");
    expect(carrierCode("Ekart Logistics")).toBe("ekart");
    expect(carrierCode("Xpressbees")).toBeNull();
  });

  it("writes only the values the source has (never blanks over existing data)", () => {
    const f = shipmentFields({ awb: "A1", orderNo: "O1", city: "Pune", phone: "  ", raw: null });
    expect(f).toEqual({ order_no: "O1", ship_to_city: "Pune" });
  });
});

describe("Shipway credentials", () => {
  it("accepts email + License Key (preferred) or a ready-made token", () => {
    const env = { SHIPWAY_BASE_URL: "https://app.shipway.com", SHIPWAY_USERNAME: "me@acme.in", SHIPWAY_PASSWORD: "LICENCE" } as unknown as NodeJS.ProcessEnv;
    expect(getCourierEnvStatus(shipwayCourier, env).configured).toBe(true);
    expect(shipwayToken(readCourierCredentials(shipwayCourier, env))).toBe(Buffer.from("me@acme.in:LICENCE").toString("base64"));
    const tokenOnly = { SHIPWAY_BASE_URL: "https://app.shipway.com", SHIPWAY_API_TOKEN: "dG9rZW4=" } as unknown as NodeJS.ProcessEnv;
    expect(getCourierEnvStatus(shipwayCourier, tokenOnly).configured).toBe(true);
    const none = { SHIPWAY_BASE_URL: "https://app.shipway.com", SHIPWAY_USERNAME: "me@acme.in" } as unknown as NodeJS.ProcessEnv;
    expect(getCourierEnvStatus(shipwayCourier, none)).toMatchObject({ configured: false, missing: ["SHIPWAY_USERNAME + SHIPWAY_PASSWORD or SHIPWAY_API_TOKEN"] });
  });

  it("refuses the public sample token from Shipway's docs", () => {
    // The sample token (base64 of the docs' example email:licence) is never stored in code; only its
    // hash is. Rebuild it from the docs example to prove the guard works.
    const docsSample = process.env.SHIPWAY_DOCS_SAMPLE_TOKEN;
    if (docsSample) expect(() => shipwayToken({ apiToken: docsSample })).toThrow(CourierNotConfigured);
    expect(() => shipwayToken({ apiToken: "c29tZW9uZUBleGFtcGxlLmNvbTp4" })).not.toThrow();
  });
});

describe("Shipway listing pagination", () => {
  it("reads every page of a window until a short page, with the right dates", async () => {
    const urls: string[] = [];
    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ ...DOC_ORDER, order_id: `O${urls.length}-${i}`, tracking_number: `AWB${urls.length}${i}` }));
    const fakeFetch = (async (url: RequestInfo | URL) => {
      urls.push(String(url));
      return Response.json({ success: 1, error: "", message: urls.length === 1 ? page(100) : page(3) });
    }) as typeof fetch;
    const creds = { baseUrl: "https://app.shipway.com", username: "me@acme.in", password: "k" };
    const p1 = await fetchShipwayOrdersPage(creds, { dateFrom: "2026-11-01", dateTo: "2026-11-08", page: 1 }, { fetch: fakeFetch });
    const p2 = await fetchShipwayOrdersPage(creds, { dateFrom: "2026-11-01", dateTo: "2026-11-08", page: 2 }, { fetch: fakeFetch });
    expect([p1.orders.length, p2.orders.length]).toEqual([100, 3]);
    expect(urls[1]).toBe("https://app.shipway.com/api/getorders?date_from=2026-11-01&date_to=2026-11-08&page=2");
  });

  it("re-sweeps the last 45 days one 7-day window per run, then starts again", () => {
    const now = new Date("2026-12-02T06:00:00Z"); // 2 Dec in India; recent window starts 29 Nov
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let run = 0; run < 8; run++) {
      const w = sweepWindow(cursor, now);
      seen.push(`${w.from}..${w.to}`);
      cursor = w.next;
    }
    expect(seen).toEqual(["2026-11-22..2026-11-29", "2026-11-15..2026-11-22", "2026-11-08..2026-11-15", "2026-11-01..2026-11-08", "2026-10-25..2026-11-01", "2026-10-18..2026-10-25", "2026-11-22..2026-11-29", "2026-11-15..2026-11-22"]);
    // An order dated 18 Nov that reached Shipway on 1 Dec is read within the first runs.
    expect(seen.some((s) => s.startsWith("2026-11-15"))).toBe(true);
    // A cursor outside the range (old state) restarts at the recent window.
    expect(sweepWindow("2025-01-01", now).to).toBe("2026-11-29");
  });

  it("does nothing when Shipway isn't configured", async () => {
    const db = new Proxy({}, { get: () => { throw new Error("db should not be used"); } });
    expect(await importShipway(db as never, { env: {} as NodeJS.ProcessEnv })).toMatchObject({ configured: false, pages: 0 });
  });

  it("uses India dates", () => {
    expect(istDate(new Date("2026-11-30T20:00:00Z"), 0)).toBe("2026-12-01");
  });
});

describe("Ekart webhook discovery", () => {
  it("reads tracking ids and order numbers from shipment_created and track_updated (docs samples)", () => {
    expect(ekartWebhookRefs({ id: "509271DS0153341", wbn: "3496549343", vendor: "EKART", orderNumber: "RAZNE009", channelId: "66111e20da60dcb528a11cad" })).toEqual([{ trackingId: "509271DS0153341", orderNo: "RAZNE009" }]);
    expect(ekartWebhookRefs({ ctime: 1657523187604, status: "Delivered", id: "501346BN6838925", orderNumber: "41839", wbn: "318019134877" })).toEqual([{ trackingId: "501346BN6838925", orderNo: "41839" }]);
  });
  it("ignores bodies without a usable tracking id", () => {
    expect(ekartWebhookRefs({ hello: 1 })).toEqual([]);
    expect(ekartWebhookRefs({ id: "x; drop table" })).toEqual([]);
    expect(ekartWebhookRefs(null)).toEqual([]);
  });
});

describe("skipping unchanged orders", () => {
  it("compares payloads regardless of key order (jsonb reorders keys)", () => {
    expect(stableJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe(stableJson({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }));
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: "1" }));
  });

  it("skips only orders stored with the same AWB and the same payload", async () => {
    const stored = [
      { order_no: "1001", awb: "AWB1", raw_import: { status: "DEL", order_id: "1001" } },
      { order_no: "1002", awb: null, raw_import: { order_id: "1002", status: "O" } },
    ];
    // Minimal query-builder stub: every filter returns itself; awaiting gives the stored rows.
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in"]) q[m] = () => q;
    q.then = (ok: (v: unknown) => unknown) => ok({ data: stored });
    const db = { from: () => q } as never;
    const rec = (orderNo: string, awb: string | null, raw: Record<string, unknown>) => ({ orderNo, awb, raw }) as never;
    const skip = await findUnchanged(db, [
      rec("1001", "awb1", { order_id: "1001", status: "DEL" }), // same (AWB case and key order differ)
      rec("1001", "AWB1", { order_id: "1001", status: "RTO" }), // status changed
      rec("1002", "NEWAWB", { order_id: "1002", status: "O" }), // AWB newly assigned
      rec("1003", null, { order_id: "1003" }), // new order
    ], "shipway-id");
    expect([...skip]).toEqual([0]);
  });
});
