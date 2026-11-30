import { describe, expect, it } from "vitest";
import { fetchShipwayOrdersPage, shipwayOrderSchema } from "@/lib/couriers/shipway/orders";
import { istDate, mapShipwayOrder, syncShipwayOrders } from "./shipway-orders";

/** First order of the docs' "Orders using diff parameter" → Successful example (trimmed scans). */
const DOC_ORDER = {
  order_id: "OD-1245-SS",
  order_total: "870.00",
  shipping_cost: "30.00",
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
};

const parse = (o: unknown) => shipwayOrderSchema.parse(o);

describe("mapShipwayOrder", () => {
  it("maps the documented order onto a shipment (grams → kg, cm boxes)", () => {
    const mapped = mapShipwayOrder(parse(DOC_ORDER));
    expect(mapped).toEqual({
      ok: true,
      items: [],
      shipment: {
        order_no: "OD-1245-SS",
        invoice_no: "OD-1245-SS",
        awb: "2976730355",
        ship_to_name: "John Doe",
        ship_to_phone: "9999999999",
        ship_to_email: "customer@email.com",
        ship_to_address1: "#321",
        ship_to_address2: "MG Road",
        ship_to_city: "Gurgaon",
        ship_to_state: "Haryana",
        ship_to_postal_code: "122001",
        ship_to_country: "IN",
        weight_kg: 0.11,
        length_cm: 20,
        width_cm: 15,
        height_cm: 10,
        declared_value: 870,
        currency: "INR",
        payment_type: "PREPAID",
        cod_amount: null,
      },
    });
  });

  it("treats COD orders as COD with the order total to collect", () => {
    const mapped = mapShipwayOrder(parse({ ...DOC_ORDER, payment_method: "COD" }));
    expect(mapped.ok && mapped.shipment).toMatchObject({ payment_type: "COD", cod_amount: 870 });
  });

  it("skips orders that have no AWB yet, and ones without a usable address", () => {
    expect(mapShipwayOrder(parse({ ...DOC_ORDER, tracking_number: "" }))).toEqual({ ok: false, reason: "no tracking number yet" });
    expect(mapShipwayOrder(parse({ ...DOC_ORDER, tracking_number: null }))).toEqual({ ok: false, reason: "no tracking number yet" });
    const noAddress = { ...DOC_ORDER, s_address: "", b_address: "" };
    expect(mapShipwayOrder(parse(noAddress))).toEqual({ ok: false, reason: "incomplete delivery address" });
  });

  it("falls back to the billing address and a sane country", () => {
    const mapped = mapShipwayOrder(parse({ ...DOC_ORDER, s_firstname: "", s_lastname: "", s_city: "", s_country: "India" }));
    expect(mapped.ok && mapped.shipment).toMatchObject({ ship_to_name: "John Doe", ship_to_city: "Gurgaon", ship_to_country: "IN" });
  });

  it("imports items only when the documented quantity is present", () => {
    const products = [
      { product: "Shampoo", product_code: "SKU-1", product_quantity: "2" },
      { product: "No qty", product_code: "SKU-2", amount: "1" },
    ];
    const mapped = mapShipwayOrder(parse({ ...DOC_ORDER, products }));
    expect(mapped.ok && mapped.items).toEqual([{ sku: "SKU-1", name: "Shampoo", qty: 2 }]);
  });
});

describe("fetchShipwayOrdersPage", () => {
  const creds = { apiToken: "dG9rZW4=", baseUrl: "https://app.shipway.com" };

  it("sends the dates and page, and reads a list of orders", async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: RequestInfo | URL) => {
      urls.push(String(url));
      return Response.json({ success: 1, error: "", message: [DOC_ORDER, { junk: true }] });
    }) as typeof fetch;
    const page = await fetchShipwayOrdersPage(creds, { dateFrom: "2026-11-01", dateTo: "2026-12-01", page: 2 }, { fetch: fetchFn });
    expect(urls[0]).toBe("https://app.shipway.com/api/getorders?date_from=2026-11-01&date_to=2026-12-01&page=2");
    expect(page.orders.map((o) => o.order_id)).toEqual(["OD-1245-SS"]);
    expect(page.invalid).toBe(1);
  });

  it("reads 'No order found' as an empty page", async () => {
    const fetchFn = (async () => Response.json({ success: 1, error: "", message: "No order found" })) as typeof fetch;
    expect(await fetchShipwayOrdersPage(creds, { dateFrom: "a", dateTo: "b", page: 1 }, { fetch: fetchFn })).toEqual({ orders: [], invalid: 0 });
  });
});

describe("syncShipwayOrders", () => {
  it("does nothing (and calls nothing) when Shipway isn't configured", async () => {
    const db = new Proxy({}, { get: () => { throw new Error("db should not be used"); } });
    const summary = await syncShipwayOrders(db as never, { env: {} as NodeJS.ProcessEnv });
    expect(summary).toMatchObject({ configured: false, pages: 0 });
  });

  it("uses India dates for the window", () => {
    expect(istDate(new Date("2026-11-30T20:00:00Z"), 0)).toBe("2026-12-01");
    expect(istDate(new Date("2026-11-30T10:00:00Z"), -30)).toBe("2026-10-31");
  });
});
