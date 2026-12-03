import "server-only";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database, Json } from "@/lib/supabase/database.types";
import { bookShipment } from "@/server/shipments/create";
import { createConfiguredAdapter } from "@/lib/couriers/registry";
import type { CarrierAdapter } from "@/lib/couriers/types";
import type { QuoteRow } from "./rank";
import { chargeableKg, volumetricKg } from "./weight";

type Db = SupabaseClient<Database>;

const pin = z.string().trim().regex(/^\d{6}$/, "Enter a 6-digit PIN code");
const phone = z
  .string()
  .trim()
  .refine((v) => v.replace(/\D/g, "").length >= 10, "Enter a 10-digit phone number");

export const parcelSchema = z
  .object({
    pickup_address_id: z.uuid("Choose a pickup address"),
    receiver: z.object({
      name: z.string().trim().min(1, "Receiver name is required").max(120),
      phone,
      email: z.union([z.literal(""), z.email("Receiver email is not valid")]).optional(),
      address1: z.string().trim().min(5, "Receiver address is too short").max(300),
      address2: z.string().trim().max(300).optional(),
      city: z.string().trim().min(1, "Receiver city is required").max(80),
      state: z.string().trim().max(80).optional(),
      postal_code: pin,
      country: z.literal("IN").default("IN"),
    }),
    items: z
      .array(
        z.object({
          sku: z.string().trim().min(1, "Each product needs a SKU or name").max(80),
          name: z.string().trim().min(1).max(200),
          batch_no: z.string().trim().max(80).optional(),
          qty: z.coerce.number().int().min(1).max(10_000),
          unit_value: z.coerce.number().min(0).max(10_000_000),
        }),
      )
      .min(1, "Add at least one product"),
    dead_kg: z.coerce.number().positive("Enter the weight").max(500),
    length_cm: z.coerce.number().positive().max(500).optional(),
    width_cm: z.coerce.number().positive().max(500).optional(),
    height_cm: z.coerce.number().positive().max(500).optional(),
    boxes: z.coerce.number().int().min(1).max(50).default(1),
    payment_type: z.enum(["PREPAID", "COD"]),
    cod_amount: z.coerce.number().min(0).max(1_000_000).optional(),
    declared_value: z.coerce.number().min(1, "Enter the declared value").max(10_000_000),
    invoice_no: z.string().trim().max(60).optional(),
    order_no: z.string().trim().max(60).optional(),
    fragile: z.boolean().default(false),
    /** Ekart needs these on every booking (GST fields and the category of goods). */
    category: z.string().trim().max(80).optional(),
    gst_amount: z.coerce.number().min(0).max(10_000_000).default(0),
    save_receiver: z.boolean().default(true),
    /** Booking a Shopify order (Shopify Orders → Ship this order). */
    shopify_order_id: z.uuid().optional(),
  })
  .superRefine((p, ctx) => {
    if (p.payment_type === "COD" && !(p.cod_amount && p.cod_amount > 0)) ctx.addIssue({ code: "custom", path: ["cod_amount"], message: "Enter the COD amount to collect" });
    const dims = [p.length_cm, p.width_cm, p.height_cm].filter((v) => v !== undefined).length;
    if (dims > 0 && dims < 3) ctx.addIssue({ code: "custom", path: ["length_cm"], message: "Enter length, width and height (or none)" });
  });
export type ParcelInput = z.infer<typeof parcelSchema>;

export interface PickupAddressRow {
  id: string;
  name: string;
  contact_name: string;
  phone: string;
  email: string | null;
  address1: string;
  address2: string | null;
  city: string;
  state: string;
  postal_code: string;
  gstin: string | null;
  registrations: Record<string, { ref?: string } | undefined>;
}

/**
 * What the courier's booking API needs beyond the shared fields (pure: unit-tested):
 * - Shipway: the pickup address's Shipway warehouse id (pickup and return) and the chosen carrier;
 * - Delhivery: the pickup address's name as registered with Delhivery;
 * - Ekart: pickup / return location (registered alias, else the full address), seller details
 *   (company, address, GSTIN), GST amounts, category of goods and service type.
 * Returns the options, or a message saying what is missing.
 */
export function courierBookingOptions(
  adapterKey: string,
  a: PickupAddressRow,
  quote: Pick<QuoteRow, "bookingOptions">,
  parcel: { category?: string; gst_amount?: number },
  ctx: { companyName: string },
): { options: Record<string, unknown> } | { missing: string } {
  const reg = a.registrations?.[adapterKey];
  const ref = reg?.ref ?? null;
  if (adapterKey === "shipway") {
    if (!ref) return { missing: `Pickup address "${a.name}" isn't linked to a Shipway warehouse yet (Settings → Pickup addresses).` };
    const carrier = quote.bookingOptions.carrier_id;
    return { options: { warehouse_id: ref, return_warehouse_id: ref, ...(carrier ? { carrier_id: String(carrier) } : {}) } };
  }
  if (adapterKey === "delhivery") {
    if (!ref) return { missing: `Pickup address "${a.name}" isn't registered with Delhivery yet (Settings → Pickup addresses).` };
    return { options: { pickup_location: ref } };
  }
  if (adapterKey === "ekart") {
    if (!a.gstin) return { missing: `Ekart needs the seller GSTIN: add it to pickup address "${a.name}".` };
    if (!parcel.category) return { missing: "Ekart needs the category of goods: fill it in under Package." };
    const phoneNo = Number(a.phone.replace(/\D/g, "").slice(-10));
    const full = { name: a.contact_name || a.name, address: [a.address1, a.address2].filter(Boolean).join(", "), city: a.city, state: a.state, country: "India", phone: phoneNo, pin: Number(a.postal_code) };
    const location = ref ? { name: ref } : full;
    return {
      options: {
        pickup_location: location,
        return_location: location,
        seller_name: ctx.companyName,
        seller_address: [a.address1, a.address2, a.city, a.state, a.postal_code].filter(Boolean).join(", "),
        seller_gst_tin: a.gstin,
        tax_value: parcel.gst_amount ?? 0,
        consignee_gst_amount: parcel.gst_amount ?? 0,
        category_of_goods: parcel.category,
        service: quote.bookingOptions.service ?? "SURFACE",
      },
    };
  }
  return { options: { ...quote.bookingOptions } };
}

export interface BookOutcome {
  ok: boolean;
  message: string;
  shipmentId?: string;
  awb?: string | null;
  labelStored?: boolean;
  warning?: string | null;
  /** Tracking sent back to Shopify (when a Shopify order was booked). */
  shopify?: { ok: boolean; message: string };
}

const orderNoFor = (now = new Date()) => `SP-${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now).replace(/-/g, "")}-${randomBytes(3).toString("hex").toUpperCase()}`;

/**
 * Save the parcel as a shipment and book it with the chosen courier through its live API (a real
 * booking). A failed booking deletes the saved shipment again, so nothing half-done is left behind.
 */
export async function bookParcel(system: Db, parcel: ParcelInput, quote: QuoteRow, ctx: { userId: string; companyName: string; cheapestAmount?: number | null }): Promise<BookOutcome> {
  const [{ data: a }, { data: courier }] = await Promise.all([
    system.from("pickup_addresses").select("id, name, contact_name, phone, email, address1, address2, city, state, postal_code, gstin, registrations, is_active").eq("id", parcel.pickup_address_id).maybeSingle(),
    system.from("couriers").select("id, name, adapter_key, settings, is_enabled").eq("id", quote.courierId).maybeSingle(),
  ]);
  if (!a || !a.is_active) return { ok: false, message: "That pickup address no longer exists." };
  if (!courier || !courier.is_enabled) return { ok: false, message: "That courier isn't available." };
  const opts = courierBookingOptions(courier.adapter_key, a as unknown as PickupAddressRow, quote, parcel, ctx);
  if ("missing" in opts) return { ok: false, message: opts.missing };
  let adapter: CarrierAdapter;
  try {
    adapter = createConfiguredAdapter(courier.adapter_key, (courier.settings ?? {}) as Record<string, unknown>);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  const now = new Date();
  const kg = chargeableKg({ deadKg: parcel.dead_kg, lengthCm: parcel.length_cm, widthCm: parcel.width_cm, heightCm: parcel.height_cm, boxes: parcel.boxes });

  const { data: shipment, error } = await system
    .from("shipments")
    .insert({
      order_no: parcel.order_no || orderNoFor(now),
      invoice_no: parcel.invoice_no || null,
      courier_id: courier.id,
      ship_to_name: parcel.receiver.name,
      ship_to_phone: parcel.receiver.phone,
      ship_to_email: parcel.receiver.email || null,
      ship_to_address1: parcel.receiver.address1,
      ship_to_address2: parcel.receiver.address2 || null,
      ship_to_city: parcel.receiver.city,
      ship_to_state: parcel.receiver.state || null,
      ship_to_postal_code: parcel.receiver.postal_code,
      ship_to_country: "IN",
      origin_city: a.city,
      origin_postal_code: a.postal_code,
      weight_kg: parcel.dead_kg,
      length_cm: parcel.length_cm ?? null,
      width_cm: parcel.width_cm ?? null,
      height_cm: parcel.height_cm ?? null,
      declared_value: parcel.declared_value,
      currency: "INR",
      payment_type: parcel.payment_type,
      cod_amount: parcel.payment_type === "COD" ? (parcel.cod_amount ?? 0) : null,
      pickup_address_id: a.id,
      boxes: parcel.boxes,
      is_fragile: parcel.fragile,
      booking_price: quote.amount,
      booking_cheapest_price: ctx.cheapestAmount ?? null,
      booking_quote: { ...quote, chargeableKg: kg, volumetricKg: volumetricKg({ deadKg: parcel.dead_kg, lengthCm: parcel.length_cm, widthCm: parcel.width_cm, heightCm: parcel.height_cm, boxes: parcel.boxes }) } as unknown as Json,
      source: parcel.shopify_order_id ? "shopify" : "manual",
    })
    .select("id, order_no")
    .single();
  if (error || !shipment) return { ok: false, message: `Saving the shipment failed: ${error?.message ?? "unknown error"}` };

  const items = parcel.items.map((i) => ({ shipment_id: shipment.id, sku: i.sku, name: i.name, batch_no: i.batch_no || null, qty: i.qty }));
  await system.from("shipment_items").insert(items);
  if (parcel.payment_type === "COD") await system.from("cod_records").insert({ shipment_id: shipment.id, amount: parcel.cod_amount ?? 0, currency: "INR" });

  const res = await bookShipment(system, shipment.id, undefined, { adapter, courierOptions: opts.options });
  if (!res.booked || !res.awb) {
    await system.from("shipments").delete().eq("id", shipment.id);
    return { ok: false, message: res.warning?.replace(/^Saved, but /, "") ?? "Booking failed." };
  }
  const awb = res.awb;
  const labelStored = res.labelStored;
  const warning = res.warning;
  // Tracked from now on (bookShipment set next_poll_at).
  await system.from("shipments").update({ booked_at: now.toISOString() }).eq("id", shipment.id);
  // The quote's breakdown is this shipment's cost until actual charges arrive (charges report / remittance).
  const lines = quoteChargeLines(shipment.id, quote);
  if (lines.length) await system.from("shipment_charges").upsert(lines, { onConflict: "shipment_id,kind,basis,source" });

  // Remember the receiver and the products for next time.
  if (parcel.save_receiver) {
    const r = parcel.receiver;
    const row = { name: r.name, phone: r.phone, email: r.email || null, address1: r.address1, address2: r.address2 || null, city: r.city, state: r.state || null, postal_code: r.postal_code, country: "IN", last_used_at: now.toISOString() };
    // Same person = same phone, PIN and name (case-insensitive): update instead of adding a copy.
    const { data: known } = await system.from("receivers").select("id").eq("phone", r.phone).eq("postal_code", r.postal_code).ilike("name", r.name).maybeSingle();
    if (known) await system.from("receivers").update(row).eq("id", known.id);
    else await system.from("receivers").insert(row);
  }
  for (const i of parcel.items) {
    const { data: prod } = await system.from("products").select("id").eq("sku", i.sku).maybeSingle();
    if (prod) await system.from("products").update({ unit_value: i.unit_value }).eq("id", prod.id);
    else await system.from("products").insert({ sku: i.sku, name: i.name, unit_value: i.unit_value });
  }
  return { ok: true, message: `Booked with ${courier.name}: AWB ${awb}`, shipmentId: shipment.id, awb, labelStored, warning };
}

/**
 * Quote breakdown → QUOTED charge lines (pure: unit-tested). Without a breakdown the whole
 * amount counts as freight.
 */
export function quoteChargeLines(shipmentId: string, quote: Pick<QuoteRow, "amount" | "breakdown" | "courierName" | "service" | "source">) {
  const b = quote.breakdown ?? {};
  const parts: [Database["public"]["Enums"]["charge_kind"], number | undefined][] = [
    ["FREIGHT", b.freight],
    ["COD", b.cod],
    ["FUEL", b.fuel],
    ["GST", b.tax],
    ["OTHER", b.other],
  ];
  const known = parts.filter(([, v]) => typeof v === "number" && v > 0) as [Database["public"]["Enums"]["charge_kind"], number][];
  const covered = Math.round(known.reduce((n, [, v]) => n + v, 0) * 100) / 100;
  const rest = Math.round((quote.amount - covered) * 100) / 100;
  if (!known.length) known.push(["FREIGHT", quote.amount]);
  else if (rest > 0.5) known.push(["OTHER", rest + (known.find(([k]) => k === "OTHER")?.[1] ?? 0)]);
  const merged = new Map(known.map(([k, v]) => [k, v]));
  return [...merged].map(([kind, amount]) => ({
    shipment_id: shipmentId,
    kind,
    basis: quote.source === "rate_card" ? ("ESTIMATED" as const) : ("QUOTED" as const),
    amount: Math.round(amount * 100) / 100,
    source: quote.source === "rate_card" ? "rate_card" : "booking",
    reference: `${quote.courierName} · ${quote.service}`,
  }));
}
