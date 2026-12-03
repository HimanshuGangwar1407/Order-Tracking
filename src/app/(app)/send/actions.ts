"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission, requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { bookParcel, parcelSchema, type BookOutcome } from "@/server/shipping/book";
import { generateManifest, schedulePickup, type OpResult } from "@/server/shipping/operations";
import { lookupPin } from "@/server/shipping/quotes";
import { getQuotesCached, type CachedQuoteResult } from "@/server/shipping/quote-cache";
import { shopifyEnvStatus } from "@/lib/shopify/config";
import { pushFulfillment } from "@/server/shopify/fulfill";
import type { QuoteRow } from "@/server/shipping/rank";

async function booker() {
  try {
    return await requirePermission("shipments.write");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}
const NO_BOOKING = "Only Admin and Dispatch users can book, schedule pickups or cancel shipments.";

const quoteInputSchema = z
  .object({
    pickup_address_id: z.uuid("Choose a pickup address"),
    dest_pin: z.string().trim().regex(/^\d{6}$/, "Enter the receiver's 6-digit PIN code"),
    dead_kg: z.coerce.number().positive("Enter the weight").max(500),
    length_cm: z.coerce.number().positive().max(500).optional(),
    width_cm: z.coerce.number().positive().max(500).optional(),
    height_cm: z.coerce.number().positive().max(500).optional(),
    boxes: z.coerce.number().int().min(1).max(50).default(1),
    payment_type: z.enum(["PREPAID", "COD"]),
    cod_amount: z.coerce.number().min(0).optional(),
    declared_value: z.coerce.number().min(0),
    /** Ask the couriers again instead of using quotes from the last 10 minutes. */
    refresh: z.boolean().optional(),
  })
  .refine((v) => v.payment_type !== "COD" || (v.cod_amount ?? 0) > 0, { path: ["cod_amount"], message: "Enter the COD amount to collect" });

export interface RatesResponse {
  ok: boolean;
  message?: string;
  result?: CachedQuoteResult;
}

/** Live quotes from every courier (read-only at the couriers). Any staff member may compare. */
export async function getRatesAction(input: unknown): Promise<RatesResponse> {
  const user = await requireUser();
  const parsed = quoteInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const v = parsed.data;
  const db = await supabaseServer();
  const { data: origin } = await db.from("pickup_addresses").select("postal_code").eq("id", v.pickup_address_id).maybeSingle();
  if (!origin) return { ok: false, message: "Pickup address not found." };
  const system = supabaseAdmin();
  const result = await getQuotesCached(system, {
    originPin: origin.postal_code,
    destPin: v.dest_pin,
    deadKg: v.dead_kg,
    lengthCm: v.length_cm,
    widthCm: v.width_cm,
    heightCm: v.height_cm,
    boxes: v.boxes,
    paymentType: v.payment_type,
    codAmount: v.cod_amount,
    declaredValue: v.declared_value,
  }, { force: v.refresh });
  await audit(system, {
    actorId: user.id,
    action: "quote.request",
    entity: "shipments",
    meta: { cached: result.cached, from: origin.postal_code, to: v.dest_pin, kg: result.chargeableKg, payment: v.payment_type, options: result.rows.length, couriers: Object.fromEntries(result.couriers.map((c) => [c.courierName, c.status])) },
  });
  return { ok: true, result };
}

// A quote coming back from the browser: only what booking needs, and only known booking keys.
const quoteSchema = z.object({
  key: z.string().max(400),
  courierId: z.uuid(),
  courierName: z.string().max(80),
  adapterKey: z.string().max(40),
  service: z.string().max(200),
  amount: z.number().min(0).max(1_000_000),
  currency: z.string().max(3),
  breakdown: z.record(z.string(), z.number()).default({}),
  includesTax: z.boolean().nullable(),
  minDays: z.number().nullable(),
  maxDays: z.number().nullable(),
  eddDate: z.string().nullable(),
  source: z.enum(["live", "rate_card"]),
  pickupAvailable: z.boolean().nullable(),
  chargedWeightKg: z.number().nullable(),
  zone: z.string().nullable(),
  bookingOptions: z.object({ carrier_id: z.string().max(40).optional(), service: z.enum(["SURFACE", "EXPRESS"]).optional() }).strict(),
  notes: z.array(z.string().max(300)).max(20).default([]),
  badges: z.array(z.enum(["cheapest", "fastest"])).default([]),
  mode: z.enum(["Surface", "Express", "Air"]).nullable().optional(),
  codAvailable: z.boolean().nullable().optional(),
});

export async function bookAction(parcelInput: unknown, quoteInput: unknown, cheapestAmount?: number | null): Promise<BookOutcome> {
  const user = await booker();
  if (!user) return { ok: false, message: NO_BOOKING };
  const parcel = parcelSchema.safeParse(parcelInput);
  if (!parcel.success) return { ok: false, message: parcel.error.issues[0]!.message };
  const quote = quoteSchema.safeParse(quoteInput);
  if (!quote.success) return { ok: false, message: "That quote is no longer valid: get rates again." };
  const system = supabaseAdmin();
  // Booking a Shopify order: only once (an order already linked to a shipment is shipped).
  const shopifyOrderId = parcel.data.shopify_order_id ?? null;
  if (shopifyOrderId) {
    const { data: so } = await system.from("shopify_orders").select("name, shipment_id, cancelled_at").eq("id", shopifyOrderId).maybeSingle();
    if (!so) return { ok: false, message: "That Shopify order no longer exists in the app." };
    if (so.cancelled_at) return { ok: false, message: `${so.name} is cancelled in Shopify.` };
    if (so.shipment_id) return { ok: false, message: `${so.name} is already booked: open it from Shopify Orders.` };
  }
  const settings = await getAppSettings();
  const cheapest = typeof cheapestAmount === "number" && cheapestAmount >= 0 && cheapestAmount <= quote.data.amount ? cheapestAmount : null;
  const res = await bookParcel(system, parcel.data, quote.data as QuoteRow, { userId: user.id, companyName: settings.companyName, cheapestAmount: cheapest });
  await audit(system, {
    actorId: user.id,
    action: res.ok ? "shipment.book" : "shipment.book_failed",
    entity: "shipments",
    entityId: res.shipmentId ?? null,
    meta: { courier: quote.data.courierName, service: quote.data.service, amount: quote.data.amount, quote_source: quote.data.source, awb: res.awb ?? null, error: res.ok ? null : res.message.slice(0, 300) },
  });
  if (res.ok && shopifyOrderId && res.shipmentId) {
    // Link the order to its shipment, then tell Shopify it shipped (tracking + customer notification).
    await system.from("shopify_orders").update({ shipment_id: res.shipmentId }).eq("id", shopifyOrderId).is("shipment_id", null);
    const pushed = shopifyEnvStatus().configured ? await pushFulfillment(system, shopifyOrderId) : { ok: false, message: "Shopify isn't connected, so the tracking wasn't sent to Shopify." };
    res.shopify = pushed;
    await audit(system, { actorId: user.id, action: pushed.ok ? "shopify.fulfillment" : "shopify.fulfillment_failed", entity: "shopify_orders", entityId: shopifyOrderId, meta: { awb: res.awb ?? null, message: pushed.message.slice(0, 300) } });
    revalidatePath("/shopify-orders");
  }
  if (res.ok) {
    revalidatePath("/shipments");
    revalidatePath("/dashboard");
  }
  return res;
}

export async function lookupPinAction(pin: string): Promise<{ city: string | null; state: string | null }> {
  await requireUser();
  if (!/^\d{6}$/.test(pin)) return { city: null, state: null };
  const r = await lookupPin(supabaseAdmin(), pin);
  return { city: r.city, state: r.state };
}

const whenSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date"),
  time: z.string().regex(/^\d{2}:\d{2}$/, "Choose a time"),
  closeTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});

export async function schedulePickupAction(ids: string[], when: unknown): Promise<OpResult> {
  const user = await booker();
  if (!user) return { ok: false, message: NO_BOOKING };
  const w = whenSchema.safeParse(when);
  if (!w.success) return { ok: false, message: w.error.issues[0]!.message };
  if (!z.array(z.uuid()).min(1).max(100).safeParse(ids).success) return { ok: false, message: "Choose shipments." };
  const system = supabaseAdmin();
  const res = await schedulePickup(system, ids, w.data);
  await audit(system, { actorId: user.id, action: "pickup.schedule", entity: "shipments", entityId: ids.length === 1 ? ids[0]! : null, meta: { shipments: ids.length, ...w.data, ok: res.ok, ref: res.ref ?? null, message: res.message.slice(0, 300) } });
  revalidatePath("/shipments");
  return res;
}

export async function manifestAction(ids: string[]): Promise<OpResult> {
  const user = await booker();
  if (!user) return { ok: false, message: NO_BOOKING };
  if (!z.array(z.uuid()).min(1).max(100).safeParse(ids).success) return { ok: false, message: "Choose shipments." };
  const system = supabaseAdmin();
  const res = await generateManifest(system, ids);
  await audit(system, { actorId: user.id, action: "manifest.create", entity: "shipments", meta: { shipments: ids.length, ok: res.ok, ref: res.ref ?? null } });
  revalidatePath("/shipments");
  return res;
}

export interface BulkPreview {
  ok: boolean;
  message?: string;
  parcels?: { rows: number[]; parcel: Record<string, unknown>; error: string | null }[];
}

/** Read a bulk booking file and validate every parcel (nothing is quoted or booked yet). */
export async function parseBulkAction(form: FormData): Promise<BulkPreview> {
  if (!(await booker())) return { ok: false, message: NO_BOOKING };
  const file = form.get("file");
  const pickupId = String(form.get("pickup_address_id") ?? "");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose the CSV or Excel file." };
  if (file.size > 4 * 1024 * 1024) return { ok: false, message: "The file is larger than 4 MB." };
  const { readSpreadsheet } = await import("@/server/shipments/import");
  const { parseBulkFile } = await import("@/server/shipping/bulk");
  const { parcels, problems } = parseBulkFile(await readSpreadsheet(file.name, await file.arrayBuffer()));
  if (problems.length) return { ok: false, message: problems[0] };
  if (parcels.length > 200) return { ok: false, message: "At most 200 parcels per file." };
  return {
    ok: true,
    parcels: parcels.map((p) => {
      const parsed = parcelSchema.safeParse({ ...p.parcel, pickup_address_id: pickupId });
      return { rows: p.rows, parcel: p.parcel, error: parsed.success ? null : `${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}` };
    }),
  };
}
