import { describe, expect, it } from "vitest";
import type { CreateShipmentInput } from "./types";
import { createDelhiveryAdapter } from "./delhivery/adapter";
import { createShipwayAdapter } from "./shipway/adapter";

const INPUT: CreateShipmentInput = {
  orderNo: "ORD-1001",
  invoiceNo: "INV-1",
  shipTo: { name: "Ravi Kumar", phone: "9999999999", email: "ravi@example.com", address1: "12, MG Road & Co #4", address2: "Near Park", city: "Pune", state: "Maharashtra", postalCode: "411001", country: "IN" },
  parcel: { weightKg: 1.25, lengthCm: 30, widthCm: 20, heightCm: 10 },
  declaredValue: 1299,
  currency: "INR",
  paymentType: "COD",
  codAmount: 1299,
  items: [{ sku: "NUT-MULTI-60", name: "Multivitamin", qty: 2 }],
};

function fakeFetch(respond: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return respond(String(url), init ?? {});
  }) as typeof fetch;
  return { fn, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Delhivery booking (docs: create.json, /api/p/edit)", () => {
  const settings = { create_defaults: { pickup_location: "Gurugram WH", seller_gst_tin: "06ABCDE1234F1Z5" } };
  const make = (respond: Parameters<typeof fakeFetch>[0], s: Record<string, unknown> = settings) => {
    const f = fakeFetch(respond);
    return { adapter: createDelhiveryAdapter({ credentials: { apiToken: "tok", baseUrl: "https://track.delhivery.com" }, settings: s }, { fetch: f.fn }), calls: f.calls };
  };

  it("sends format=json&data=<payload> with the registered pickup location and returns the waybill", async () => {
    const { adapter, calls } = make(() => json({ success: true, packages: [{ waybill: "1490012345678", status: "Success", refnum: "ORD-1001" }] }));
    const result = await adapter.createShipment(INPUT);
    expect(result.awb).toBe("1490012345678");
    expect(calls[0]!.url).toBe("https://track.delhivery.com/api/cmu/create.json");
    expect(calls[0]!.init.method).toBe("POST");
    const body = String(calls[0]!.init.body);
    expect(body.startsWith("format=json&data=")).toBe(true);
    const data = JSON.parse(body.slice("format=json&data=".length));
    expect(data.pickup_location).toEqual({ name: "Gurugram WH" });
    expect(data.shipments[0]).toMatchObject({ order: "ORD-1001", payment_mode: "COD", cod_amount: 1299, pin: "411001", weight: "1250", quantity: "2", country: "India", seller_gst_tin: "06ABCDE1234F1Z5" });
    expect(data.shipments[0].add).toBe("12, MG Road   Co  4, Near Park"); // & and # aren't accepted (docs)
  });

  it("reports the documented error response", async () => {
    const doc = { cash_pickups_count: 0, package_count: 0, upload_wbn: "UPL2091701343621419496", rmk: "An internal Error has occurred, Please get in touch with client.support@delhivery.com", packages: [], success: false, error: true };
    const { adapter } = make(() => json(doc));
    await expect(adapter.createShipment(INPUT)).rejects.toThrow(/internal Error/);
  });

  it("needs the pickup location in the booking settings", async () => {
    const { adapter, calls } = make(() => json({}), {});
    await expect(adapter.createShipment(INPUT)).rejects.toThrow(/pickup_location/);
    expect(calls).toHaveLength(0);
  });

  it("cancels with cancellation \"true\" and checks the documented status", async () => {
    const { adapter, calls } = make(() => json({ status: true, waybill: "72510221966", remark: "Shipment has been cancelled", order_id: "6543536547676" }));
    await adapter.cancelShipment("72510221966");
    expect(calls[0]!.url).toBe("https://track.delhivery.com/api/p/edit");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ waybill: "72510221966", cancellation: "true" });
    const refused = make(() => json({ status: false, remark: "Shipment already in transit" }));
    await expect(refused.adapter.cancelShipment("1")).rejects.toThrow(/already in transit/);
  });
});

describe("Shipway booking (docs: v2orders, Cancel)", () => {
  const settings = { create_defaults: { warehouse_id: "6430", return_warehouse_id: "6430" } };
  const make = (respond: Parameters<typeof fakeFetch>[0], s: Record<string, unknown> = settings) => {
    const f = fakeFetch(respond);
    return { adapter: createShipwayAdapter({ credentials: { apiToken: "dG9r", baseUrl: "https://app.shipway.com" }, settings: s }, { fetch: f.fn }), calls: f.calls };
  };

  it("pushes the order and returns the AWB and label URL from the documented 201 response", async () => {
    const doc = { success: true, message: "Order has been added successfully.", awb_response: { success: true, message: "AWB No. assigned Successfully", AWB: "1333110020164", carrier_id: "3411", shipping_url: "https://app.shipway.com/shipping_labels/a3359e03e70ae96dd4f97cfe788fa859_thermal.pdf" } };
    const { adapter, calls } = make(() => json(doc, 201));
    const result = await adapter.createShipment(INPUT);
    expect(result).toMatchObject({ awb: "1333110020164", labelUrl: doc.awb_response.shipping_url });
    expect(calls[0]!.url).toBe("https://app.shipway.com/api/v2orders");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({ order_id: "ORD-1001", warehouse_id: "6430", payment_type: "C", shipping_zipcode: "411001", shipping_firstname: "Ravi", shipping_lastname: "Kumar", shipping_country: "India", order_weight: "1250" });
    expect(body.products).toEqual([{ product: "Multivitamin", product_code: "NUT-MULTI-60", product_quantity: "2", price: "0", discount: "0" }]);
  });

  it("reports the documented invalid-data response", async () => {
    const { adapter } = make(() => json({ success: false, message: "warehouse_id not exists., return_warehouse_id not exists." }));
    await expect(adapter.createShipment(INPUT)).rejects.toThrow(/warehouse_id not exists/);
  });

  it("needs the warehouse IDs in the booking settings", async () => {
    const { adapter } = make(() => json({}), {});
    await expect(adapter.createShipment(INPUT)).rejects.toThrow(/warehouse_id/);
  });

  it("cancels by AWB and reports the documented failure", async () => {
    const ok = make(() => json({ error: false, success: true, message: "Selected orders have been unassigned for 1 out of 1 successfully..", shipment_success_tracking_numbers: "81126908074" }));
    await ok.adapter.cancelShipment("81126908074");
    expect(JSON.parse(String(ok.calls[0]!.init.body))).toEqual({ awb_number: ["81126908074"] });
    const bad = make(() => json({ error: true, success: false, message: "Please select processing, manifested orders to unassign them." }, 201));
    await expect(bad.adapter.cancelShipment("1")).rejects.toThrow(/processing, manifested/);
  });
});
