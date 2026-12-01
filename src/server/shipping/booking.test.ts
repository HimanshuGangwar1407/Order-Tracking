import { describe, expect, it } from "vitest";
import { courierBookingOptions, parcelSchema, type PickupAddressRow } from "./book";
import { writeAdapter } from "./mode";

const ADDRESS: PickupAddressRow = {
  id: "a1",
  name: "Roorkee WH",
  contact_name: "Ravi",
  phone: "+91 98765 43210",
  email: null,
  address1: "Plot 4",
  address2: null,
  city: "Roorkee",
  state: "Uttarakhand",
  postal_code: "247661",
  gstin: "05ABCDE1234F1Z5",
  registrations: { shipway: { ref: "110452" }, delhivery: { ref: "Roorkee WH" } },
};
const live = { companyName: "Acme", testMode: false };

describe("booking options per courier", () => {
  it("Shipway: warehouse id for pickup and return, plus the chosen carrier", () => {
    expect(courierBookingOptions("shipway", ADDRESS, { bookingOptions: { carrier_id: "81737" } }, {}, live)).toEqual({ options: { warehouse_id: "110452", return_warehouse_id: "110452", carrier_id: "81737" } });
  });

  it("Delhivery: the registered warehouse name", () => {
    expect(courierBookingOptions("delhivery", ADDRESS, { bookingOptions: {} }, {}, live)).toEqual({ options: { pickup_location: "Roorkee WH" } });
  });

  it("not registered → a clear message instead of a failed booking", () => {
    const r = courierBookingOptions("delhivery", { ...ADDRESS, registrations: {} }, { bookingOptions: {} }, {}, live);
    expect(r).toEqual({ missing: 'Pickup address "Roorkee WH" isn\'t registered with Delhivery yet (Settings → Pickup addresses).' });
  });

  it("a test registration doesn't count for a real booking", () => {
    const a = { ...ADDRESS, registrations: { shipway: { ref: "TEST-1", test: true } } };
    expect(courierBookingOptions("shipway", a, { bookingOptions: {} }, {}, live)).toHaveProperty("missing");
    expect(courierBookingOptions("shipway", a, { bookingOptions: {} }, {}, { ...live, testMode: true })).toHaveProperty("options");
  });

  it("Ekart: full pickup/return location when no alias, seller and GST fields, service", () => {
    const r = courierBookingOptions("ekart", ADDRESS, { bookingOptions: { service: "EXPRESS" } }, { category: "Nutritional supplements", gst_amount: 54 }, live);
    expect(r).toEqual({
      options: {
        pickup_location: { name: "Ravi", address: "Plot 4", city: "Roorkee", state: "Uttarakhand", country: "India", phone: 9876543210, pin: 247661 },
        return_location: { name: "Ravi", address: "Plot 4", city: "Roorkee", state: "Uttarakhand", country: "India", phone: 9876543210, pin: 247661 },
        seller_name: "Acme",
        seller_address: "Plot 4, Roorkee, Uttarakhand, 247661",
        seller_gst_tin: "05ABCDE1234F1Z5",
        tax_value: 54,
        consignee_gst_amount: 54,
        category_of_goods: "Nutritional supplements",
        service: "EXPRESS",
      },
    });
    const alias = courierBookingOptions("ekart", { ...ADDRESS, registrations: { ekart: { ref: "Roorkee WH" } } }, { bookingOptions: {} }, { category: "x" }, live);
    expect(alias).toMatchObject({ options: { pickup_location: { name: "Roorkee WH" }, service: "SURFACE" } });
    expect(courierBookingOptions("ekart", { ...ADDRESS, gstin: null }, { bookingOptions: {} }, { category: "x" }, live)).toEqual({ missing: 'Ekart needs the seller GSTIN: add it to pickup address "Roorkee WH".' });
    expect(courierBookingOptions("ekart", ADDRESS, { bookingOptions: {} }, {}, live)).toHaveProperty("missing");
  });
});

describe("test mode", () => {
  const env = { DELHIVERY_API_TOKEN: "t", DELHIVERY_BASE_URL: "https://track.delhivery.com", SHIPWAY_BASE_URL: "https://app.shipway.com", SHIPWAY_USERNAME: "u@example.com", SHIPWAY_PASSWORD: "p" };

  it("off: the live adapter", () => {
    expect(writeAdapter("delhivery", {}, false, env).kind).toBe("live");
  });

  it("on: Delhivery staging when its staging token is set, otherwise simulated; Shipway/Ekart simulated", () => {
    const staging = writeAdapter("delhivery", {}, true, { ...env, DELHIVERY_STAGING_API_TOKEN: "s" });
    expect(staging).toMatchObject({ kind: "sandbox", label: "Delhivery staging" });
    expect(writeAdapter("delhivery", {}, true, env)).toMatchObject({ kind: "simulated" });
    expect(writeAdapter("shipway", {}, true, env)).toMatchObject({ kind: "simulated" });
    expect(writeAdapter("ekart", {}, true, env)).toMatchObject({ kind: "simulated" });
  });
});

describe("parcel form validation", () => {
  const base = {
    pickup_address_id: "11111111-1111-4111-8111-111111111111",
    receiver: { name: "Asha", phone: "98765 43210", address1: "12 MG Road", city: "Delhi", postal_code: "110001" },
    items: [{ sku: "VIT-C", name: "Vitamin C", qty: 2, unit_value: 250 }],
    dead_kg: 1.2,
    payment_type: "PREPAID",
    declared_value: 500,
  };
  it("accepts a prepaid parcel and defaults boxes to 1", () => {
    const p = parcelSchema.parse(base);
    expect(p.boxes).toBe(1);
    expect(p.receiver.country).toBe("IN");
  });
  it("COD needs an amount; sizes are all or none; PIN is 6 digits", () => {
    expect(parcelSchema.safeParse({ ...base, payment_type: "COD" }).error?.issues[0]?.message).toBe("Enter the COD amount to collect");
    expect(parcelSchema.safeParse({ ...base, length_cm: 10 }).error?.issues[0]?.message).toBe("Enter length, width and height (or none)");
    expect(parcelSchema.safeParse({ ...base, receiver: { ...base.receiver, postal_code: "1100" } }).error?.issues[0]?.message).toBe("Enter a 6-digit PIN code");
  });
});
