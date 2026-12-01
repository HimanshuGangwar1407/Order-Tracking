import { describe, expect, it } from "vitest";
import { addBadges, addDaysIst, chooseQuote, sortQuotes, type QuoteRow } from "./rank";
import { daysFromRateCard, estimateFromRateCard, parseRateCard, zoneFor, type RateCard } from "./rate-card";
import { chargeableKg, volumetricKg } from "./weight";

describe("chargeable weight", () => {
  it("volumetric = L×W×H/5000 per box; chargeable = the higher of dead and volumetric", () => {
    expect(volumetricKg({ deadKg: 1, lengthCm: 40, widthCm: 30, heightCm: 20 })).toBe(4.8);
    expect(volumetricKg({ deadKg: 1, lengthCm: 40, widthCm: 30, heightCm: 20, boxes: 2 })).toBe(9.6);
    expect(chargeableKg({ deadKg: 1, lengthCm: 40, widthCm: 30, heightCm: 20 })).toBe(4.8);
    expect(chargeableKg({ deadKg: 6, lengthCm: 40, widthCm: 30, heightCm: 20 })).toBe(6);
    expect(chargeableKg({ deadKg: 1.25 })).toBe(1.25); // no size: dead weight
  });
});

const csv = (s: string) => s.trim().split("\n").map((l) => l.split(","));
const CARD_CSV = csv(`
zone,min_kg,max_kg,price,extra_per_kg,days
A,0,0.5,35,,1
A,0.5,2,55,20,2
D,0,0.5,60,,5
D,0.5,2,90,40,6
E,0,2,150,60,8
`);

describe("rate card", () => {
  it("zones from PINs", () => {
    expect(zoneFor("247661", "247667")).toBe("A");
    expect(zoneFor("247661", "248001")).toBe("B");
    expect(zoneFor("110001", "400001")).toBe("C");
    expect(zoneFor("247661", "560001")).toBe("D");
    expect(zoneFor("247661", "781001")).toBe("E"); // Guwahati
    expect(zoneFor("247661", "190001")).toBe("E"); // Srinagar
  });

  it("parses slabs and reports bad rows", () => {
    const p = parseRateCard([...CARD_CSV, ["D", "2", "1", "10"], ["", "", "", ""]]);
    expect(p.slabs).toHaveLength(5);
    expect(p.slabs[1]).toEqual({ zone: "A", min_kg: 0.5, max_kg: 2, price: 55, extra_per_kg: 20, days: 2 });
    expect(p.problems).toEqual(["Row 7: needs a zone, max_kg above min_kg and a price."]);
    expect(parseRateCard(csv("weight,cost\n1,2")).problems[0]).toMatch(/Columns needed/);
  });

  const card: RateCard = { slabs: parseRateCard(CARD_CSV).slabs, cod_percent: 2, cod_min: 30, fuel_percent: 10, gst_percent: 18 };

  it("freight from the slab, COD (higher of % and minimum), fuel on freight, GST on all", () => {
    const q = estimateFromRateCard(card, { originPin: "247661", destPin: "560001", chargeableKg: 1.2, paymentType: "COD", codAmount: 2000 }, "Acme")!;
    // D 0.5–2 kg = 90; COD max(30, 40) = 40; fuel 9; GST 18% of 139 = 25.02
    expect(q).toMatchObject({ service: "Acme (rate card)", amount: 164.02, zone: "D", maxDays: 6, includesTax: true, breakdown: { freight: 90, cod: 40, fuel: 9, tax: 25.02 } });
    expect(q.notes).toEqual(["Estimated from rate card (zone D)"]);
    const prepaid = estimateFromRateCard(card, { originPin: "247661", destPin: "560001", chargeableKg: 0.4, paymentType: "PREPAID" }, "Acme")!;
    expect(prepaid.amount).toBe(77.88); // (60 + 6) × 1.18
  });

  it("above the top slab: extra per started kg; none configured → no estimate", () => {
    const q = estimateFromRateCard({ ...card, fuel_percent: 0, gst_percent: 0 }, { originPin: "247661", destPin: "560001", chargeableKg: 3.2, paymentType: "PREPAID" }, "Acme")!;
    expect(q.amount).toBe(90 + 2 * 40);
    expect(estimateFromRateCard(card, { originPin: "247661", destPin: "248001", chargeableKg: 1, paymentType: "PREPAID" }, "Acme")).toBeNull(); // no zone B
    expect(daysFromRateCard(card, "247661", "781001", 1)).toBe(8);
    expect(daysFromRateCard(null, "247661", "781001", 1)).toBeNull();
  });
});

const row = (p: Partial<QuoteRow>): QuoteRow => ({ key: p.service ?? "x", courierId: "c1", courierName: "C", adapterKey: "x", service: "x", amount: 100, currency: "INR", breakdown: {}, includesTax: null, minDays: null, maxDays: null, eddDate: null, source: "live", pickupAvailable: null, chargedWeightKg: null, zone: null, bookingOptions: {}, notes: [], badges: [], ...p });

describe("comparing quotes", () => {
  const rows = [row({ service: "slow-cheap", amount: 90, maxDays: 6 }), row({ service: "fast", amount: 140, maxDays: 2, courierId: "c2" }), row({ service: "no-days", amount: 95 }), row({ service: "fast-dearer", amount: 160, maxDays: 2 })];

  it("Cheapest and Fastest badges (fastest ties broken by price)", () => {
    const b = addBadges(rows);
    expect(b.find((r) => r.service === "slow-cheap")!.badges).toEqual(["cheapest"]);
    expect(b.find((r) => r.service === "fast")!.badges).toEqual(["fastest"]);
    expect(b.find((r) => r.service === "fast-dearer")!.badges).toEqual([]);
    expect(addBadges([row({ amount: 50, maxDays: 1 })])[0]!.badges).toEqual(["cheapest", "fastest"]);
    expect(addBadges([])).toEqual([]);
  });

  it("sorts by price or by speed (unknown days last)", () => {
    expect(sortQuotes(rows, "price").map((r) => r.service)).toEqual(["slow-cheap", "no-days", "fast", "fast-dearer"]);
    expect(sortQuotes(rows, "speed").map((r) => r.service)).toEqual(["fast", "fast-dearer", "slow-cheap", "no-days"]);
  });

  it("chooses by rule for bulk booking", () => {
    expect(chooseQuote(rows, "cheapest")!.service).toBe("slow-cheap");
    expect(chooseQuote(rows, "fastest")!.service).toBe("fast");
    expect(chooseQuote(rows, "preferred", "c2")!.service).toBe("fast");
    expect(chooseQuote(rows, "preferred", "missing")!.service).toBe("slow-cheap");
    expect(chooseQuote([], "cheapest")).toBeNull();
  });

  it("expected delivery date = today (IST) + days", () => {
    expect(addDaysIst(3, Date.parse("2026-12-01T20:00:00Z"))).toBe("2026-12-05"); // 02 Dec IST + 3
    expect(addDaysIst(null)).toBeNull();
  });
});

describe("bulk booking file", () => {
  it("one parcel per order no., several rows = several products; declared value defaults to the products' value", async () => {
    const { parseBulkFile, BULK_TEMPLATE } = await import("./bulk");
    const { parcelSchema } = await import("./book");
    const t = csv(`
order_no,receiver_name,phone,address,city,pin,sku,product,qty,unit_value,weight_kg,payment,cod_amount
A1,Asha,9876543210,12 MG Road,Delhi,110001,VIT-C,Vitamin C,2,250,1.2,COD,500
A1,Asha,9876543210,12 MG Road,Delhi,110001,ZN,Zinc,1,100,1.2,COD,500
A2,Ravi,9876500000,4 Park St,Kolkata,700016,ZN,Zinc,3,100,0.8,Prepaid,
`);
    const { parcels, problems } = parseBulkFile(t);
    expect(problems).toEqual([]);
    expect(parcels).toHaveLength(2);
    expect(parcels[0]!.rows).toEqual([2, 3]);
    expect(parcels[0]!.parcel).toMatchObject({ order_no: "A1", payment_type: "COD", cod_amount: 500, declared_value: 600, dead_kg: 1.2 });
    expect(parcels[0]!.parcel.items).toHaveLength(2);
    expect(parcels[1]!.parcel).toMatchObject({ payment_type: "PREPAID", declared_value: 300 });
    // Every parcel is valid input for booking once a pickup address is chosen.
    for (const p of parcels) expect(parcelSchema.safeParse({ ...p.parcel, pickup_address_id: "11111111-1111-4111-8111-111111111111" }).success).toBe(true);
    expect(parseBulkFile(csv("name,phone\nx,y")).problems[0]).toMatch(/Missing columns/);
    expect(parseBulkFile(BULK_TEMPLATE.trim().split("\n").map((l) => l.split(","))).parcels).toHaveLength(1);
  });
});
