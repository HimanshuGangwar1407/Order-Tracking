import { randomUUID } from "node:crypto";
import { eventDedupeHash } from "@/server/tracking/normalize";
import { deriveShipmentState } from "@/server/tracking/state";
import { createRng, type Rng } from "@/lib/couriers/mock/rng";
import type { StatusMapping } from "@/lib/couriers/mapping";
import type { NormalizedStatus } from "@/lib/couriers/types";
import { HUB_CITIES, INDIAN_PLACES, INTERNATIONAL_PLACES, findPlace, type Place } from "@/lib/geo/places";

/**
 * Realistic demo data (all rows is_demo = true): products with batches, customers across India
 * plus some international ones, ~300 shipments over the last 90 days on the three real couriers,
 * full tracking timelines, PODs, COD and RTO records, exceptions and notes. Pure and seeded, so
 * the same seed and `now` always give the same data (except fresh UUIDs).
 */

export interface DemoCourier {
  id: string;
  code: "delhivery" | "ekart" | "shipway";
  mapping: StatusMapping;
}

export const DEMO_PRODUCTS = [
  { sku: "NUT-WHEY-1KG", name: "Whey Protein 1 kg, Chocolate", price: 2499 },
  { sku: "NUT-MULTI-60", name: "Multivitamin Tablets (60)", price: 649 },
  { sku: "NUT-OMEGA-90", name: "Omega-3 Fish Oil Capsules (90)", price: 899 },
  { sku: "NUT-VITD-60", name: "Vitamin D3 2000 IU (60)", price: 399 },
  { sku: "HRB-ASHW-60", name: "Ashwagandha Root Extract (60)", price: 549 },
  { sku: "HRB-TULSI-30", name: "Tulsi Drops 30 ml", price: 249 },
  { sku: "PC-HAIROIL-200", name: "Herbal Hair Oil 200 ml", price: 349 },
  { sku: "PC-FACEWASH-100", name: "Neem Face Wash 100 ml", price: 199 },
  { sku: "PC-SUNSCR-50", name: "Sunscreen SPF 50, 50 g", price: 449 },
  { sku: "PC-ALOE-150", name: "Aloe Vera Gel 150 g", price: 229 },
  { sku: "HM-BP-MON", name: "Digital BP Monitor", price: 1899 },
  { sku: "HM-OXI-01", name: "Fingertip Pulse Oximeter", price: 999 },
  { sku: "HM-THERMO-01", name: "Digital Thermometer", price: 299 },
  { sku: "BB-DIAPER-M", name: "Baby Diapers Medium (64)", price: 1149 },
];

const FIRST = ["Aarav", "Priya", "Rohan", "Ananya", "Vikram", "Diya", "Kabir", "Meera", "Arjun", "Ishita", "Rahul", "Sneha", "Aditya", "Pooja", "Karan", "Neha", "Siddharth", "Kavya", "Manish", "Lakshmi", "Imran", "Fatima", "Gurpreet", "Harpreet", "Joseph", "Mary", "Suresh", "Divya", "Nikhil", "Riya"];
const LAST = ["Sharma", "Patel", "Iyer", "Reddy", "Gupta", "Nair", "Singh", "Das", "Mehta", "Khan", "Joshi", "Kulkarni", "Menon", "Pillai", "Banerjee", "Chatterjee", "Agarwal", "Verma", "Rao", "Fernandes"];
const DISTRIBUTORS = ["Sai Distributors", "Shree Ganesh Pharma", "Balaji Medical Agencies", "Om Health Mart", "Lakshmi Traders", "Apollo Wellness Store", "Green Valley Organics", "Care & Cure Chemists", "Navkar Enterprises", "Sunrise Retail"];
const STREETS = ["MG Road", "Station Road", "Gandhi Nagar", "Nehru Place", "Civil Lines", "Park Street", "Anna Salai", "Linking Road", "Banjara Hills Rd 12", "Sector 18", "Ring Road", "Market Yard"];
const NDR_REASONS = ["Consignee not available", "Customer refused delivery", "Address incomplete / not found", "COD amount not ready", "Customer asked for future delivery", "Premises closed"];
const RTO_REASONS: [string, string][] = [
  ["CUSTOMER_REFUSED", "Customer refused delivery"],
  ["NOT_AVAILABLE", "Consignee not available after 3 attempts"],
  ["ADDRESS_ISSUE", "Incomplete or incorrect address"],
  ["COD_NOT_READY", "COD amount not ready"],
];
const ORIGIN: Place = INDIAN_PLACES.find((p) => p.city === "Gurugram")!;

type Outcome =
  | "CREATED" | "PICKUP_SCHEDULED" | "PICKED_UP" | "IN_TRANSIT" | "AT_HUB" | "OUT_FOR_DELIVERY" | "DELIVERED" | "DELIVERED_LATE"
  | "DELIVERY_FAILED" | "ON_HOLD" | "DELAYED" | "RTO_INITIATED" | "RTO_DELIVERED" | "LOST" | "DAMAGED" | "CANCELLED";

interface Step {
  status: NormalizedStatus | null;
  at: number; // ms
  place: Place;
  hub: string;
  remark: string;
  /** Override for an "unknown courier status" event. */
  raw?: { status: string; code: string | null };
}

export interface DemoData {
  products: { id: string; sku: string; name: string; is_demo: true; selling_price?: number; unit_value?: number; cost_price?: number; category?: string }[];
  customers: { id: string; name: string; company: string | null; phone: string; email: string | null; is_demo: true }[];
  shipments: Record<string, unknown>[];
  items: Record<string, unknown>[];
  events: Record<string, unknown>[];
  pods: Record<string, unknown>[];
  cod: Record<string, unknown>[];
  /** Weekly COD remittances per courier for the REMITTED demo COD (is_demo). */
  remittances: Record<string, unknown>[];
  /** Courier charges per demo shipment (quoted at booking), for Analytics. */
  charges: Record<string, unknown>[];
  remittanceItems: Record<string, unknown>[];
  rto: Record<string, unknown>[];
  exceptions: Record<string, unknown>[];
  exceptionNotes: Record<string, unknown>[];
  shipmentNotes: Record<string, unknown>[];
  /** Delivered shipments that get a drawn signature image uploaded to Storage. */
  signatures: { shipmentId: string; receiver: string }[];
}

const H = 3_600_000;
const D = 24 * H;

export function generateDemoData(opts: { now: Date; couriers: DemoCourier[]; count?: number; seed?: string; staffId?: string | null }): DemoData {
  const rng = createRng(opts.seed ?? "demo-v1");
  const now = opts.now.getTime();
  const count = opts.count ?? 300;
  const byCode = new Map(opts.couriers.map((c) => [c.code, c]));
  const out: DemoData = { products: [], customers: [], shipments: [], items: [], events: [], pods: [], cod: [], remittances: [], remittanceItems: [], charges: [], rto: [], exceptions: [], exceptionNotes: [], shipmentNotes: [], signatures: [] };

  // Demo products carry a cost price (≈ 40–55 % of the price), category and price, for Analytics.
  for (const p of DEMO_PRODUCTS) {
    out.products.push({ id: randomUUID(), sku: p.sku, name: p.name, is_demo: true, selling_price: p.price, unit_value: p.price, cost_price: Math.round(p.price * (0.4 + rng.next() * 0.15)), category: demoCategory(p.sku) });
  }

  // Customers: distributors (repeat buyers) and individuals; ~8% international.
  type Customer = DemoData["customers"][number] & { place: Place; address: string; contact: string };
  const customers: Customer[] = [];
  for (let i = 0; i < 70; i++) {
    const international = i % 12 === 11;
    const place = international ? rng.pick(INTERNATIONAL_PLACES) : rng.pick(INDIAN_PLACES);
    const distributor = !international && i < DISTRIBUTORS.length * 2 && i % 2 === 0;
    const person = `${rng.pick(FIRST)} ${rng.pick(LAST)}`;
    const company = distributor ? DISTRIBUTORS[(i / 2) % DISTRIBUTORS.length]! : null;
    const phone = international ? `+${place.country === "AE" ? "971 5" : place.country === "GB" ? "44 7" : place.country === "US" ? "1 646" : "977 98"}${rng.int(1000000, 9999999)}` : `+91 ${rng.pick(["98", "97", "96", "88", "70", "63"])}${rng.int(10000000, 99999999)}`;
    const c: Customer = {
      id: randomUUID(),
      name: company ?? person,
      company,
      phone,
      email: rng.next() < 0.7 ? `${person.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com` : null,
      is_demo: true,
      place,
      address: `${rng.int(1, 450)}, ${rng.pick(STREETS)}`,
      contact: person,
    };
    customers.push(c);
    out.customers.push({ id: c.id, name: c.name, company: c.company, phone: c.phone, email: c.email, is_demo: true });
  }

  const awbSeq = { delhivery: 1490012300000 + rng.int(0, 9999), ekart: 5000000 + rng.int(0, 99999), shipway: 77100000 + rng.int(0, 9999) };
  const awbFor = (code: DemoCourier["code"]) => {
    if (code === "delhivery") return String(++awbSeq.delhivery);
    if (code === "ekart") return `FMPC${String(++awbSeq.ekart).padStart(10, "0")}`;
    return `SW${++awbSeq.shipway}IN`;
  };

  for (let n = 0; n < count; n++) {
    const id = randomUUID();
    const customer = customers[Math.floor(Math.pow(rng.next(), 1.6) * customers.length)]!;
    const place = customer.place;
    const international = place.country !== "IN";
    const courierCode: DemoCourier["code"] = international ? "shipway" : rng.weighted({ delhivery: 42, ekart: 34, shipway: 24 });
    const courier = byCode.get(courierCode) ?? opts.couriers[0]!;

    // Spread over 90 days, a bit busier recently; business hours IST (~03:30–13:30 UTC).
    const ageDays = Math.min(89.5, Math.pow(rng.next(), 1.25) * 90);
    const createdDay = now - ageDays * D;
    const created = Math.min(now - 2 * H, startOfDayUtc(createdDay) + (4 + rng.next() * 9) * H);
    const age = (now - created) / D;
    const outcome = pickOutcome(rng, age);

    const sameState = place.state === ORIGIN.state;
    const transitDays = international ? rng.int(5, 9) : sameState ? rng.int(1, 2) : rng.int(2, 5);
    const slaDays = international ? 9 : sameState ? 2 : 5;
    const pickupAt = created + (2 + rng.next() * 18) * H;
    const edd = new Date(pickupAt + slaDays * D);
    const steps = buildSteps(rng, { outcome, created, pickupAt, transitDays, place, international });
    const visible = steps.filter((s) => s.at <= now - 5 * 60_000);
    if (visible.length === 0) visible.push(steps[0]!);

    // Items
    const lines = rng.int(1, 3);
    let declared = 0;
    const used = new Set<number>();
    for (let l = 0; l < lines; l++) {
      let pi = rng.int(0, DEMO_PRODUCTS.length - 1);
      while (used.has(pi)) pi = (pi + 1) % DEMO_PRODUCTS.length;
      used.add(pi);
      const prod = DEMO_PRODUCTS[pi]!;
      const qty = customer.company ? rng.int(5, 40) : rng.int(1, 3);
      declared += prod.price * qty;
      const batchMonth = new Date(created - rng.int(20, 160) * D);
      out.items.push({
        id: randomUUID(),
        shipment_id: id,
        product_id: out.products[pi]!.id,
        sku: prod.sku,
        name: prod.name,
        batch_no: `B${String(batchMonth.getUTCFullYear()).slice(2)}${String(batchMonth.getUTCMonth() + 1).padStart(2, "0")}-${String(rng.int(1, 60)).padStart(3, "0")}`,
        qty,
      });
    }

    const cod = !international && !customer.company && rng.next() < 0.45;
    const events = visible.map((s) => toEvent(courier, s, id));
    const state = deriveShipmentState(
      events.map((e) => ({ status: e.status as NormalizedStatus | null, occurred_at: e.occurred_at as string, location: e.location as string | null })),
      { status: "CREATED", statusAt: new Date(created).toISOString(), edd: isoDate(edd) },
      new Date(now),
    );
    out.events.push(...events);

    const dispatched = visible.some((s) => s.status === "PICKED_UP") ? new Date(pickupAt).toISOString() : null;
    const weight = Math.round((0.3 + rng.next() * (customer.company ? 14 : 3)) * 10) / 10;
    out.shipments.push({
      id,
      order_no: `ORD-${10421 + n}`,
      invoice_no: `INV/26-27/${String(3120 + n).padStart(5, "0")}`,
      customer_id: customer.id,
      ship_to_name: customer.company ? customer.contact : customer.name,
      ship_to_phone: customer.phone,
      ship_to_email: customer.email,
      ship_to_address1: customer.company ? `${customer.company}, ${customer.address}` : customer.address,
      ship_to_address2: rng.next() < 0.3 ? `Near ${rng.pick(["City Hospital", "Bus Stand", "Main Market", "Railway Station", "Post Office"])}` : null,
      ship_to_city: place.city,
      ship_to_state: place.state,
      ship_to_postal_code: place.postal,
      ship_to_country: place.country,
      weight_kg: weight,
      length_cm: rng.pick([20, 25, 30, 40]),
      width_cm: rng.pick([15, 20, 25]),
      height_cm: rng.pick([8, 10, 15, 20]),
      declared_value: declared,
      currency: "INR",
      payment_type: cod ? "COD" : "PREPAID",
      cod_amount: cod ? declared : null,
      courier_id: courier.id,
      awb: awbFor(courierCode),
      origin_city: ORIGIN.city,
      origin_postal_code: ORIGIN.postal,
      ...state,
      dispatched_at: dispatched,
      edd: isoDate(edd),
      cancelled_at: state.current_status === "CANCELLED" ? state.current_status_at : null,
      next_poll_at: null,
      created_at: new Date(created).toISOString(),
      is_demo: true,
    });

    const status = state.current_status;
    const lastStep = visible[visible.length - 1]!;

    // POD for delivered shipments
    if (status === "DELIVERED") {
      const self = rng.next() < 0.7;
      const receiver = self ? (customer.company ? customer.contact : customer.name) : `${rng.pick(FIRST)} ${rng.pick(LAST)}`;
      out.pods.push({
        id: randomUUID(),
        shipment_id: id,
        receiver_name: receiver,
        relation: self ? "Self" : rng.pick(["Family member", "Security guard", "Neighbour", "Colleague"]),
        otp_verified: rng.next() < 0.75,
        delivered_at: state.delivered_at,
        raw: { demo: true },
      });
      if (rng.next() < 0.35) out.signatures.push({ shipmentId: id, receiver });
    }

    // COD
    if (cod && !["RTO_INITIATED", "RTO_DELIVERED", "CANCELLED"].includes(status)) {
      const deliveredAgo = state.delivered_at ? (now - Date.parse(state.delivered_at)) / D : 0;
      const codStatus = status === "DELIVERED" ? (deliveredAgo > 7 ? "REMITTED" : "COLLECTED") : status === "LOST" ? "DISPUTED" : "PENDING";
      out.cod.push({
        id: randomUUID(),
        shipment_id: id,
        amount: declared,
        currency: "INR",
        status: codStatus,
        collected_at: status === "DELIVERED" ? state.delivered_at : null,
        remitted_at: codStatus === "REMITTED" ? new Date(Date.parse(state.delivered_at!) + rng.int(5, 8) * D).toISOString() : null,
        remittance_ref: codStatus === "REMITTED" ? `UTR${rng.int(100000000, 999999999)}` : null,
        remitted_amount: codStatus === "REMITTED" ? declared : null,
        notes: codStatus === "DISPUTED" ? "Shipment lost: claim raised with courier" : null,
        expected_remittance_on: status === "DELIVERED" ? new Date(Date.parse(state.delivered_at!) + 7 * D).toISOString().slice(0, 10) : null,
      });
    }

    // RTO
    if (status === "RTO_INITIATED" || status === "RTO_DELIVERED") {
      const [code, reason] = rng.pick(RTO_REASONS);
      const rtoStep = visible.find((s) => s.status === "RTO_INITIATED");
      out.rto.push({
        id: randomUUID(),
        shipment_id: id,
        reason_code: code,
        reason,
        status: status === "RTO_DELIVERED" ? rng.pick(["RECEIVED", "CLOSED"]) : rng.pick(["INITIATED", "IN_TRANSIT"]),
        initiated_at: new Date(rtoStep?.at ?? lastStep.at).toISOString(),
        received_at: status === "RTO_DELIVERED" ? state.current_status_at : null,
        condition: status === "RTO_DELIVERED" ? rng.pick(["GOOD", "GOOD", "GOOD", "DAMAGED", "PARTIAL"]) : null,
      });
    }

    // Exceptions (the exception engine would raise the same ones)
    const exc = (type: string, priority: string, title: string, details: string, resolved: boolean, openedAt: number) => {
      const eid = randomUUID();
      const assigned = !resolved && opts.staffId && rng.next() < 0.5;
      out.exceptions.push({
        id: eid,
        shipment_id: id,
        type,
        priority,
        status: resolved ? "RESOLVED" : assigned ? "IN_PROGRESS" : "OPEN",
        title,
        details,
        assignee_id: assigned || resolved ? (opts.staffId ?? null) : null,
        follow_up_at: !resolved && rng.next() < 0.5 ? new Date(now + rng.int(1, 4) * D).toISOString() : null,
        resolution_reason: resolved ? rng.pick(["Delivered after follow-up", "Customer reached", "Courier claim settled", "Returned to warehouse"]) : null,
        resolution_note: resolved ? "Closed after confirmation from the courier." : null,
        opened_at: new Date(openedAt).toISOString(),
        last_detected_at: new Date(Math.min(now, openedAt + D)).toISOString(),
        resolved_at: resolved ? new Date(Math.min(now, openedAt + rng.int(1, 4) * D)).toISOString() : null,
        resolved_by: resolved ? (opts.staffId ?? null) : null,
      });
      if (assigned && rng.next() < 0.7) {
        out.exceptionNotes.push({ id: randomUUID(), exception_id: eid, author_id: opts.staffId, body: rng.pick(["Called the customer, will confirm tomorrow.", "Escalated to the courier's key account manager.", "Asked the courier for a re-attempt.", "Customer confirmed the address by WhatsApp."]) });
      }
    };
    const failed = visible.filter((s) => s.status === "DELIVERY_FAILED");
    if (status === "DELIVERY_FAILED" || (failed.length && status !== "RTO_DELIVERED" && status !== "RTO_INITIATED")) {
      exc("FAILED_DELIVERY", "HIGH", "Delivery attempt failed", failed.at(-1)?.remark ?? "Delivery attempt failed", status === "DELIVERED", failed.at(-1)?.at ?? lastStep.at);
    }
    if (status === "RTO_INITIATED" || status === "RTO_DELIVERED") exc("RTO", "HIGH", "Shipment returning to origin (RTO)", "Courier marked the shipment for return to origin.", status === "RTO_DELIVERED", lastStep.at);
    if (status === "LOST") exc("LOST", "CRITICAL", "Shipment lost", "Courier reported the shipment as lost.", false, lastStep.at);
    if (status === "DAMAGED") exc("DAMAGED", "CRITICAL", "Shipment damaged", "Courier reported damage at the hub.", false, lastStep.at);
    if (status === "ON_HOLD" && /address/i.test(lastStep.remark)) exc("ADDRESS_ISSUE", "HIGH", "Address issue", lastStep.remark, false, lastStep.at);
    if (state.is_delayed && !["RTO_INITIATED", "RTO_DELIVERED", "LOST", "DAMAGED"].includes(status)) {
      exc("SLA_BREACH", "MEDIUM", "Past the expected delivery date", `Expected by ${isoDate(edd)}.`, status === "DELIVERED", Math.min(now, edd.getTime() + D));
    }
    const lastScanAgo = (now - lastStep.at) / H;
    if (!["DELIVERED", "RTO_DELIVERED", "CANCELLED", "LOST", "CREATED", "PICKUP_SCHEDULED"].includes(status) && lastScanAgo > 48) {
      exc("NO_SCAN", "MEDIUM", `No scan for ${Math.round(lastScanAgo)} hours`, `Last scan: ${lastStep.remark} at ${lastStep.hub}.`, false, lastStep.at + 48 * H);
    }
    if (visible.some((s) => s.raw)) exc("UNKNOWN_STATUS", "LOW", "Unknown courier status", "The courier sent a status the app doesn't recognise yet.", rng.next() < 0.5, lastStep.at);

    if (rng.next() < 0.12) {
      out.shipmentNotes.push({
        id: randomUUID(),
        shipment_id: id,
        author_id: opts.staffId ?? null,
        body: rng.pick(["Customer asked for evening delivery.", "Fragile: packed with extra bubble wrap.", "Distributor will collect from the courier hub.", "Invoice copy sent by email.", "Replacement order for an earlier damaged parcel."]),
        created_at: new Date(Math.min(now, created + rng.int(1, 30) * H)).toISOString(),
      });
    }
  }
  addDemoRemittances(out, rng);
  addDemoCharges(out, rng);
  return out;
}

const demoCategory = (sku: string) => (sku.startsWith("NUT") ? "Nutrition" : sku.startsWith("HRB") ? "Herbal" : sku.startsWith("PC") ? "Personal care" : sku.startsWith("HM") ? "Health monitors" : "Other");

/** Freight by weight (+18 % GST), COD charge (2 %, min ₹30) and an RTO charge for returned parcels. */
function addDemoCharges(out: DemoData, rng: ReturnType<typeof createRng>) {
  for (const s of out.shipments) {
    if (s.current_status === "CANCELLED") continue;
    const kg = Number(s.weight_kg ?? 1);
    const freight = Math.round((45 + Math.ceil(kg / 0.5) * (18 + rng.int(0, 8))) * 100) / 100;
    const lines: [string, number][] = [["FREIGHT", freight], ["GST", Math.round(freight * 0.18 * 100) / 100]];
    if (s.payment_type === "COD") lines.push(["COD", Math.max(30, Math.round(Number(s.cod_amount ?? 0) * 0.02 * 100) / 100)]);
    if (s.current_status === "RTO_INITIATED" || s.current_status === "RTO_DELIVERED") lines.push(["RTO", freight]);
    for (const [kind, amount] of lines) out.charges.push({ shipment_id: s.id, kind, basis: "QUOTED", amount, source: "booking", reference: "demo" });
  }
}

/** Group the REMITTED demo COD into one remittance per courier and week, with realistic deductions. */
function addDemoRemittances(out: DemoData, rng: ReturnType<typeof createRng>) {
  const shipments = new Map(out.shipments.map((s) => [s.id as string, s]));
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const c of out.cod) {
    if (c.status !== "REMITTED" || !c.remitted_at) continue;
    const s = shipments.get(c.shipment_id as string)!;
    const d = new Date(c.remitted_at as string);
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
    const key = `${s.courier_id}|${monday.toISOString().slice(0, 10)}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  let n = 0;
  for (const [key, cods] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const [courierId, week] = key.split("|") as [string, string];
    const id = randomUUID();
    const ref = `DEMO-REM-${week.replace(/-/g, "")}-${++n}`;
    const utr = `DEMOUTR${rng.int(10000000, 99999999)}`;
    const gross = Math.round(cods.reduce((s, c) => s + Number(c.amount), 0) * 100) / 100;
    const freight = Math.round(cods.length * rng.int(45, 75) * 100) / 100;
    const codCharges = Math.round(gross * 0.02 * 100) / 100;
    const remittedOn = new Date(Date.parse(`${week}T00:00:00Z`) + 4 * D).toISOString().slice(0, 10);
    out.remittances.push({ id, courier_id: courierId, remittance_ref: ref, utr, remitted_on: remittedOn, gross_amount: gross, freight_deduction: freight, cod_charges: codCharges, rto_charges: 0, other_deductions: 0, net_amount: Math.round((gross - freight - codCharges) * 100) / 100, status: "REMITTED", source: "demo", is_demo: true });
    for (const c of cods) {
      const s = shipments.get(c.shipment_id as string)!;
      out.remittanceItems.push({ remittance_id: id, shipment_id: s.id, awb: s.awb, order_no: s.order_no, cod_amount: c.amount, delivered_on: (c.collected_at as string | null)?.slice(0, 10) ?? null });
      c.remittance_id = id;
      c.remittance_ref = ref;
      c.utr = utr;
      c.remitted_at = `${remittedOn}T12:00:00+05:30`;
    }
  }
}

function pickOutcome(rng: Rng, age: number): Outcome {
  if (age < 1.5) return rng.weighted({ CREATED: 22, PICKUP_SCHEDULED: 26, PICKED_UP: 22, IN_TRANSIT: 20, CANCELLED: 4, ON_HOLD: 6 });
  if (age < 7)
    return rng.weighted({ IN_TRANSIT: 26, AT_HUB: 12, OUT_FOR_DELIVERY: 12, DELIVERED: 24, DELIVERY_FAILED: 8, ON_HOLD: 5, DELAYED: 6, RTO_INITIATED: 4, DAMAGED: 1, LOST: 1, CANCELLED: 1 });
  return rng.weighted({ DELIVERED: 64, DELIVERED_LATE: 11, RTO_DELIVERED: 7, RTO_INITIATED: 3, CANCELLED: 4, LOST: 2, DAMAGED: 2, DELAYED: 3, DELIVERY_FAILED: 2, ON_HOLD: 2 });
}

function buildSteps(rng: Rng, s: { outcome: Outcome; created: number; pickupAt: number; transitDays: number; place: Place; international: boolean }): Step[] {
  const o = s.outcome;
  const dest = s.place;
  const hubCity = s.international ? "Delhi" : nearestHub(dest);
  const hubPlace = findPlace(hubCity) ?? ORIGIN;
  const steps: Step[] = [];
  const add = (status: NormalizedStatus | null, at: number, place: Place, hub: string, remark: string, raw?: Step["raw"]) => steps.push({ status, at, place, hub, remark, raw });

  add("CREATED", s.created, ORIGIN, "Gurugram Warehouse", "Shipment manifested");
  if (o === "CANCELLED" && rng.next() < 0.5) {
    add("CANCELLED", s.created + rng.int(1, 6) * H, ORIGIN, "Gurugram Warehouse", "Cancelled by seller before pickup");
    return steps;
  }
  add("PICKUP_SCHEDULED", s.created + 0.5 * H, ORIGIN, "Gurugram Warehouse", "Pickup scheduled");
  if (o === "CANCELLED") {
    add("CANCELLED", s.pickupAt + 2 * H, ORIGIN, "Gurugram Warehouse", "Pickup cancelled by seller");
    return steps;
  }
  if (o === "ON_HOLD" && rng.next() < 0.4) {
    add("ON_HOLD", s.pickupAt, ORIGIN, "Gurugram Warehouse", "Pickup failed: shipment not ready");
    return steps;
  }
  add("PICKED_UP", s.pickupAt, ORIGIN, "Gurugram_Bilaspur_HB (Gurgaon)", "Shipment picked up");
  const t = s.transitDays * D;
  add("IN_TRANSIT", s.pickupAt + 5 * H, ORIGIN, "Gurugram_Bilaspur_HB (Gurgaon)", "Bag dispatched from origin hub");
  if (hubPlace.city !== dest.city) add("IN_TRANSIT", s.pickupAt + t * 0.45, hubPlace, `${hubPlace.city}_Hub (${hubPlace.city})`, "Arrived at transit hub");
  if (s.international) add("IN_TRANSIT", s.pickupAt + t * 0.6, hubPlace, "Delhi_Airport_GW (Delhi)", "Departed origin country: export customs cleared");
  if (o === "LOST") {
    add("LOST", s.pickupAt + t + 3 * D, hubPlace, `${hubPlace.city}_Hub (${hubPlace.city})`, "Shipment untraceable: marked lost");
    return steps;
  }
  if (o === "DAMAGED") {
    add("DAMAGED", s.pickupAt + t * 0.6, hubPlace, `${hubPlace.city}_Hub (${hubPlace.city})`, "Shipment damaged in transit");
    return steps;
  }
  if (o === "DELAYED" || o === "DELIVERED_LATE") {
    add("DELAYED", s.pickupAt + t * 0.7, hubPlace, `${hubPlace.city}_Hub (${hubPlace.city})`, rng.pick(["Delayed due to heavy rain", "Operational delay at hub", "Vehicle breakdown: rescheduled", "Delayed: missed connection"]));
    if (o === "DELAYED") return steps;
  }
  if (rng.next() < 0.04) add(null, s.pickupAt + t * 0.75, hubPlace, `${hubPlace.city}_Hub (${hubPlace.city})`, "Misrouted: re-forwarded", { status: "Misroute", code: "MR03" });
  const late = o === "DELIVERED_LATE" ? rng.int(2, 4) * D : 0;
  const atDest = s.pickupAt + t * 0.85 + late;
  add("AT_HUB", atDest, dest, `${dest.city}_DC (${dest.city})`, "Reached destination delivery centre");
  if (o === "ON_HOLD") {
    add("ON_HOLD", atDest + 4 * H, dest, `${dest.city}_DC (${dest.city})`, rng.pick(["Held: address incomplete, awaiting customer", "Held at hub: consignee requested hold"]));
    return steps;
  }
  const dayStart = startOfDayUtc(atDest + 20 * H) + 3.5 * H; // ~09:00 IST next morning
  add("OUT_FOR_DELIVERY", dayStart, dest, `${dest.city}_DC (${dest.city})`, "Out for delivery");
  if (o === "OUT_FOR_DELIVERY" || o === "AT_HUB" || o === "IN_TRANSIT" || o === "PICKED_UP" || o === "PICKUP_SCHEDULED" || o === "CREATED") {
    return truncateTo(steps, o);
  }
  if (o === "DELIVERY_FAILED" || o === "RTO_INITIATED" || o === "RTO_DELIVERED") {
    const attempts = o === "DELIVERY_FAILED" ? rng.int(1, 2) : 3;
    let at = dayStart;
    for (let a = 0; a < attempts; a++) {
      if (a > 0) add("OUT_FOR_DELIVERY", at, dest, `${dest.city}_DC (${dest.city})`, "Out for delivery (re-attempt)");
      add("DELIVERY_FAILED", at + 6 * H, dest, `${dest.city}_DC (${dest.city})`, rng.pick(NDR_REASONS));
      at += D;
    }
    if (o === "DELIVERY_FAILED") return steps;
    add("RTO_INITIATED", at, dest, `${dest.city}_DC (${dest.city})`, "RTO initiated: returning to seller");
    add("RTO_INITIATED", at + t * 0.5, hubPlace, `${hubPlace.city}_Hub (${hubPlace.city})`, "RTO in transit");
    if (o === "RTO_DELIVERED") add("RTO_DELIVERED", at + t + D, ORIGIN, "Gurugram Warehouse", "RTO delivered to seller");
    return steps;
  }
  add("DELIVERED", dayStart + rng.int(2, 8) * H, dest, `${dest.city}_DC (${dest.city})`, "Delivered to consignee");
  return steps;
}

/** For in-flight outcomes, keep events up to the step that matches the outcome. */
function truncateTo(steps: Step[], o: Outcome): Step[] {
  const order: NormalizedStatus[] = ["CREATED", "PICKUP_SCHEDULED", "PICKED_UP", "IN_TRANSIT", "AT_HUB", "OUT_FOR_DELIVERY"];
  const limit = order.indexOf(o as NormalizedStatus);
  if (limit < 0) return steps;
  const out: Step[] = [];
  for (const s of steps) {
    const idx = s.status ? order.indexOf(s.status) : -1;
    if (idx > limit) break;
    out.push(s);
  }
  return out;
}

function nearestHub(p: Place): string {
  let best = HUB_CITIES[0]!;
  let bestD = Infinity;
  for (const h of HUB_CITIES) {
    const hp = findPlace(h);
    if (!hp) continue;
    const d = (hp.lat - p.lat) ** 2 + (hp.lng - p.lng) ** 2;
    if (d < bestD) {
      bestD = d;
      best = h;
    }
  }
  return best;
}

/** The courier's own raw status for a normalised status (first matching code in its map). */
function rawFor(courier: DemoCourier, status: NormalizedStatus): { rawStatus: string; rawCode: string | null } | null {
  for (const [code, mapped] of Object.entries(courier.mapping.codes)) {
    if (mapped !== status) continue;
    if (courier.code === "delhivery") {
      if (/^(PP|PU|CN)\//.test(code) || code === "DL/DTO") continue; // reverse-pickup codes
      const [type, ...rest] = code.split("/");
      return { rawCode: `${type}/${titleCase(rest.join("/"))}`, rawStatus: titleCase(rest.join("/")) };
    }
    if (courier.code === "shipway") {
      if (/^R/.test(code) && code !== "RTO" && code !== "RTD") continue; // reverse-flow codes
      return { rawCode: code, rawStatus: SHIPWAY_LABELS[code] ?? code };
    }
    return { rawCode: null, rawStatus: titleCase(code) };
  }
  return null;
}

const SHIPWAY_LABELS: Record<string, string> = {
  DEL: "Delivered", INT: "In Transit", UND: "Undelivered", RTO: "RTO", RTD: "RTO Delivered", CAN: "Canceled", SCH: "Shipment Booked",
  ONH: "On Hold", OOD: "Out For Delivery", OFD: "Out for Delivery", PKF: "Pickup Failed", PCAN: "Pickup Cancelled",
};

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bRto\b/g, "RTO");
}

function toEvent(courier: DemoCourier, s: Step, shipmentId: string): Record<string, unknown> {
  const raw = s.raw ? { rawStatus: s.raw.status, rawCode: s.raw.code } : s.status ? rawFor(courier, s.status) : null;
  const rawStatus = raw?.rawStatus ?? s.remark;
  const rawCode = raw?.rawCode ?? null;
  const occurred = new Date(s.at).toISOString();
  const jitter = (v: number) => Math.round((v + (Math.sin(s.at) * 0.02)) * 10000) / 10000;
  return {
    id: randomUUID(),
    shipment_id: shipmentId,
    status: s.raw ? null : s.status,
    raw_status: rawStatus,
    raw_code: rawCode,
    description: s.remark,
    location: s.hub,
    lat: jitter(s.place.lat),
    lng: jitter(s.place.lng),
    occurred_at: occurred,
    source: "SEED",
    raw_payload: { demo: true, courier: courier.code, status: rawStatus, code: rawCode, location: s.hub, remark: s.remark },
    dedupe_hash: eventDedupeHash({ occurredAt: occurred, rawCode, rawStatus, location: s.hub }),
  };
}

function startOfDayUtc(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
