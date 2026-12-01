import { describe, expect, it } from "vitest";
import { buildDelhiveryCreatePayload, buildDelhiveryWarehouse, createDelhiveryAdapter, delhiveryChargesToQuote, delhiveryServiceability } from "./delhivery/adapter";
import { buildEkartAddress, ekartRatesToQuotes, ekartServiceability } from "./ekart/adapter";
import { buildShipwayOrderPayload, buildShipwayWarehouse, createShipwayAdapter, shipwayPickupResult, shipwayRatesToQuotes } from "./shipway/adapter";
import type { CreateShipmentInput, PickupAddressInput } from "./types";

// Response shapes recorded from the live APIs (read-only calls, 2026-12-01), values trimmed.
const SHIPWAY_RATES_COD = {
  success: "success",
  rate_card: [
    { carrier_id: 81737, courier_name: "Ekart Surface (2 kg)", delivery_charge: 87.5, rto_charge: 52.5, cod_charges: 22.5, charged_weight: 2, zone: 5 },
    { carrier_id: 19339, courier_name: "Amazon Surface (0.5kg)", delivery_charge: 86, rto_charge: 86, cod_charges: 27, charged_weight: 1.5, zone: 5 },
  ],
};
const DELHIVERY_CHARGES = [
  { status: "Delivered", zone: "B", charge_DL: 97, charge_COD: 0, charge_FS: 0, gross_amount: 107.57, total_amount: 126.93, charge_DPH: 3.57, charge_LM: 5, charge_PEAK: 2, charged_weight: 1200, tax_data: { SGST: 9.68, CGST: 9.68, IGST: 0 } },
];
const EKART_V3 = [
  { tat: { min: 2, max: 3 }, forwardDeliveredCharges: { forwardFreight: "90.00", forwardFuelSurcharge: "0.00", codCharges: "0.00", deliveredTotalTax: "16.20", totalForwardDeliveredEstimate: "106.20" }, isReverse: false },
];
const ADDRESS: PickupAddressInput = { name: "Roorkee WH", companyName: "Acme Nutrients", contactName: "Ravi", phone: "+91 98765 43210", email: "wh@example.com", address1: "Plot 4, Industrial Area", address2: "Phase 2", city: "Roorkee", state: "Uttarakhand", postalCode: "247661", country: "IN", gstin: "05ABCDE1234F1Z5" };

function fakeFetch(body: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fn, calls };
}

describe("Shipway rates", () => {
  it("one quote per carrier: freight + COD charge, with the carrier id for booking", () => {
    const q = shipwayRatesToQuotes(SHIPWAY_RATES_COD.rate_card.map((r) => ({ ...r, carrier_id: String(r.carrier_id) })));
    expect(q[0]).toMatchObject({ service: "Ekart Surface (2 kg)", amount: 110, breakdown: { freight: 87.5, cod: 22.5 }, chargedWeightKg: 2, zone: "5", includesTax: null, bookingOptions: { carrier_id: "81737" } });
    expect(q[0]!.notes).toContain("RTO charge if returned: ₹52.5");
  });

  it("calls the documented endpoint with the documented query names", async () => {
    const f = fakeFetch(SHIPWAY_RATES_COD);
    const a = createShipwayAdapter({ credentials: { apiToken: "dGVzdDp0ZXN0", baseUrl: "https://shipway.test" }, settings: {} }, { fetch: f.fn });
    const quotes = await a.getRates!({ originPostalCode: "247661", originCountry: "IN", destination: { postalCode: "110001", country: "IN" }, parcel: { weightKg: 1.2, lengthCm: 20, widthCm: 15, heightCm: 10 }, paymentType: "COD", codAmount: 999 });
    expect(quotes).toHaveLength(2);
    const url = new URL(f.calls[0]!.url);
    expect(url.pathname).toBe("/api/getshipwaycarrierrates");
    expect(Object.fromEntries(url.searchParams)).toEqual({ fromPincode: "247661", toPincode: "110001", paymentType: "cod", weight: "1.2", length: "20", breadth: "15", height: "10", cummulativePrice: "999" });
  });

  it("pickup: an error flag means not scheduled (documented error sample)", () => {
    expect(() => shipwayPickupResult({ success: "", error: 1, message: "Order Ids may be not found" })).toThrow(/Order Ids may be not found/);
    expect(shipwayPickupResult({ success: 1, error: "", message: "Pickup created", pickup_id: 77 })).toEqual({ ref: "77", message: "Pickup created" });
  });

  it("booking takes warehouses from the pickup address (courier options)", () => {
    const input: CreateShipmentInput = { orderNo: "O1", shipTo: { name: "A B", phone: "9876543210", address1: "x", city: "Delhi", postalCode: "110001", country: "IN" }, parcel: { weightKg: 1 }, declaredValue: 500, currency: "INR", paymentType: "PREPAID", items: [{ sku: "S", name: "N", qty: 1 }], courierOptions: { warehouse_id: "110452", return_warehouse_id: "110452", carrier_id: "81737" } };
    expect(() => buildShipwayOrderPayload(input, {})).not.toThrow();
    expect(() => buildShipwayOrderPayload({ ...input, courierOptions: {} }, {})).toThrow(/warehouse_id/);
  });

  it("warehouse body uses the documented fields", () => {
    expect(buildShipwayWarehouse(ADDRESS)).toEqual({ title: "Roorkee WH", company: "Acme Nutrients", contact_person_name: "Ravi", email: "wh@example.com", phone: "+91-9876543210", address_1: "Plot 4, Industrial Area", address_2: "Phase 2", city: "Roorkee", state: "Uttarakhand", country: "IN", pincode: "247661", gst_no: "05ABCDE1234F1Z5" });
  });
});

describe("Delhivery rates and serviceability", () => {
  it("charge row → quote with GST, freight and other charges; COD charge flagged as missing", () => {
    const q = delhiveryChargesToQuote(DELHIVERY_CHARGES[0]!, "COD");
    expect(q).toMatchObject({ service: "Delhivery Surface", amount: 126.93, includesTax: true, chargedWeightKg: 1.2, zone: "B", breakdown: { freight: 97, tax: 19.36, other: 10.57 } });
    expect(q.notes).toContain("COD charge not included: Delhivery's rate API has no COD input");
    expect(delhiveryChargesToQuote(DELHIVERY_CHARGES[0]!, "PREPAID").notes).not.toContain("COD charge not included: Delhivery's rate API has no COD input");
  });

  it("asks for the chargeable weight (volumetric, divisor 5000) in grams", async () => {
    const f = fakeFetch(DELHIVERY_CHARGES);
    const a = createDelhiveryAdapter({ credentials: { apiToken: "t", baseUrl: "https://dl.test" }, settings: {} }, { fetch: f.fn });
    await a.getRates!({ originPostalCode: "247661", originCountry: "IN", destination: { postalCode: "110001", country: "IN" }, parcel: { weightKg: 1, lengthCm: 40, widthCm: 30, heightCm: 20 }, paymentType: "PREPAID" });
    const url = new URL(f.calls[0]!.url);
    expect(url.pathname).toBe("/api/kinko/v1/invoice/charges/.json");
    expect(Object.fromEntries(url.searchParams)).toEqual({ md: "S", cgm: "4800", o_pin: "247661", d_pin: "110001", ss: "Delivered" });
  });

  it("pin-codes: empty = not serviceable; COD flag respected; city/state from district/state_code", () => {
    expect(delhiveryServiceability([]).serviceable).toBe(false);
    const row = [{ postal_code: { pin: 110001, pre_paid: "Y", cod: "N", pickup: "Y", district: "New Delhi", state_code: "DL", is_oda: "N" } }];
    expect(delhiveryServiceability(row, "PREPAID")).toMatchObject({ serviceable: true, cod: false, city: "New Delhi", state: "DL" });
    expect(delhiveryServiceability(row, "COD")).toMatchObject({ serviceable: false, message: "Prepaid only: no COD at this PIN" });
  });

  it("booking takes the pickup location from the pickup address", () => {
    const input: CreateShipmentInput = { orderNo: "O1", shipTo: { name: "A", phone: "9876543210", address1: "x", city: "Delhi", postalCode: "110001", country: "IN" }, parcel: { weightKg: 1 }, declaredValue: 500, currency: "INR", paymentType: "PREPAID", items: [{ sku: "S", name: "N", qty: 1 }], courierOptions: { pickup_location: "Roorkee WH" } };
    const payload = buildDelhiveryCreatePayload(input, {});
    expect(payload.pickup_location).toEqual({ name: "Roorkee WH" });
    expect(payload.shipments[0]).not.toHaveProperty("pickup_location");
  });

  it("warehouse body has the documented required fields", () => {
    expect(Object.keys(buildDelhiveryWarehouse(ADDRESS)).sort()).toEqual(["address", "city", "country", "email", "name", "phone", "pin", "registered_name", "return_address", "return_city", "return_country", "return_pin", "return_state"]);
  });
});

describe("Ekart rates and serviceability", () => {
  it("v3 row → quote with TAT and full breakdown", () => {
    expect(ekartRatesToQuotes(EKART_V3, "SURFACE")[0]).toMatchObject({ service: "Ekart Surface", amount: 106.2, minDays: 2, maxDays: 3, includesTax: true, breakdown: { freight: 90, fuel: 0, cod: 0, tax: 16.2 }, bookingOptions: { service: "SURFACE" } });
  });

  it("v2 serviceability: status false, no COD, and city/state", () => {
    expect(ekartServiceability({ status: false, remark: "Pincode is not serviceable" })).toMatchObject({ serviceable: false, message: "Pincode is not serviceable" });
    const ok = { status: true, remark: "Pincode is serviceable", details: { cod: false, max_cod_amount: 49999, forward_pickup: true, forward_drop: true, city: "Delhi", state: "Delhi" } };
    expect(ekartServiceability(ok, "PREPAID")).toMatchObject({ serviceable: true, city: "Delhi", state: "Delhi", maxCodAmount: 49999 });
    expect(ekartServiceability(ok, "COD")).toMatchObject({ serviceable: false, message: "No COD at this PIN" });
  });

  it("address body follows the location schema (10-digit phone number)", () => {
    expect(buildEkartAddress(ADDRESS)).toEqual({ alias: "Roorkee WH", phone: 9876543210, address_line1: "Plot 4, Industrial Area", address_line2: "Phase 2", pincode: 247661, city: "Roorkee", state: "Uttarakhand", country: "India" });
  });
});
