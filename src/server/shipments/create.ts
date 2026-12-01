// Not marked server-only so scripts/tests can reuse it; callers pass the clients.
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import type { CarrierAdapter, CreateShipmentInput } from "@/lib/couriers/types";
import { refreshShipmentTracking } from "@/server/tracking/ingest";

type Db = SupabaseClient<Database>;

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const optionalNumber = (min: number, max: number, label: string) =>
  z
    .union([z.literal(""), z.coerce.number().min(min, `${label} must be at least ${min}`).max(max, `${label} is too large`)])
    .optional()
    .nullable()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v));

export const itemSchema = z.object({
  sku: text(60).min(1, "Every product line needs a SKU"),
  name: text(200).min(1, "Every product line needs a name"),
  batch_no: optionalText(60),
  qty: z.coerce.number().int("Quantity must be a whole number").min(1, "Quantity must be at least 1").max(100000),
});

/** One shipment, as entered in the form or a spreadsheet row. */
export const shipmentInputSchema = z
  .object({
    mode: z.enum(["book", "track", "draft"]),
    courier_id: z.uuid("Choose a courier").optional().nullable(),
    awb: optionalText(40).refine((v) => v === null || /^[A-Za-z0-9-]{4,40}$/.test(v), "The AWB may only contain letters, digits and '-'"),
    order_no: text(100).min(1, "Enter the order number"),
    invoice_no: optionalText(100),
    customer_name: text(200).min(1, "Enter the customer's name"),
    customer_company: optionalText(200),
    phone: optionalText(30),
    email: z.union([z.literal(""), z.email("The email address is not valid")]).optional().nullable().transform((v) => v || null),
    address1: text(300).min(1, "Enter the delivery address"),
    address2: optionalText(300),
    city: text(100).min(1, "Enter the city"),
    state: optionalText(100),
    postal_code: text(20).min(1, "Enter the PIN / postal code"),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, "Country must be a 2-letter code like IN"),
    weight_kg: optionalNumber(0.001, 1000, "Weight"),
    length_cm: optionalNumber(0.1, 500, "Length"),
    width_cm: optionalNumber(0.1, 500, "Width"),
    height_cm: optionalNumber(0.1, 500, "Height"),
    declared_value: optionalNumber(0, 100_000_000, "Value"),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default("INR"),
    payment_type: z.enum(["PREPAID", "COD"]),
    cod_amount: optionalNumber(0, 100_000_000, "COD amount"),
    items: z.array(itemSchema).max(100).default([]),
    courier_options: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.country === "IN" && !/^\d{6}$/.test(v.postal_code)) ctx.addIssue({ code: "custom", path: ["postal_code"], message: "An Indian PIN code has 6 digits" });
    if (v.payment_type === "COD" && (v.cod_amount === null || v.cod_amount <= 0)) ctx.addIssue({ code: "custom", path: ["cod_amount"], message: "Enter the COD amount to collect" });
    if (v.mode !== "draft" && !v.courier_id) ctx.addIssue({ code: "custom", path: ["courier_id"], message: "Choose a courier" });
    if (v.mode === "track" && !v.awb) ctx.addIssue({ code: "custom", path: ["awb"], message: "Enter the AWB you already have" });
    if (v.mode === "book" && v.items.length === 0) ctx.addIssue({ code: "custom", path: ["items"], message: "Add at least one product to book with the courier" });
    if (v.mode === "book" && !v.weight_kg) ctx.addIssue({ code: "custom", path: ["weight_kg"], message: "Enter the weight to book with the courier" });
    if (v.mode === "book" && !v.phone) ctx.addIssue({ code: "custom", path: ["phone"], message: "The courier needs the customer's phone number" });
  });
export type ShipmentInput = z.infer<typeof shipmentInputSchema>;

export interface CreateOutcome {
  id: string;
  awb: string | null;
  booked: boolean;
  labelStored: boolean;
  tracked: boolean;
  /** Booking or tracking problem (the shipment itself was saved). */
  warning: string | null;
}

/** Find a customer by phone (or name when no phone), else create one. */
async function upsertCustomer(db: Db, input: ShipmentInput): Promise<string | null> {
  const name = input.customer_company ?? input.customer_name;
  let query = db.from("customers").select("id").limit(1);
  query = input.phone ? query.eq("phone", input.phone) : query.ilike("name", name);
  const { data } = await query.maybeSingle();
  if (data) return data.id;
  const { data: created, error } = await db
    .from("customers")
    .insert({ name, company: input.customer_company, phone: input.phone, email: input.email })
    .select("id")
    .single();
  if (error) throw new Error(`Saving the customer failed: ${error.message}`);
  return created.id;
}

/** Products by SKU (created when new) so items link to the catalogue for product trace. */
async function productIds(db: Db, items: ShipmentInput["items"]): Promise<Map<string, string>> {
  const skus = [...new Set(items.map((i) => i.sku))];
  if (!skus.length) return new Map();
  const { data } = await db.from("products").select("id, sku").in("sku", skus);
  const map = new Map((data ?? []).map((p) => [p.sku, p.id]));
  const missing = items.filter((i, idx, arr) => !map.has(i.sku) && arr.findIndex((x) => x.sku === i.sku) === idx);
  if (missing.length) {
    const { data: created, error } = await db.from("products").insert(missing.map((i) => ({ sku: i.sku, name: i.name }))).select("id, sku");
    if (error) throw new Error(`Saving products failed: ${error.message}`);
    for (const p of created ?? []) map.set(p.sku, p.id);
  }
  return map;
}

function shipmentRow(input: ShipmentInput) {
  return {
    order_no: input.order_no,
    invoice_no: input.invoice_no,
    ship_to_name: input.customer_name,
    ship_to_phone: input.phone,
    ship_to_email: input.email,
    ship_to_address1: input.address1,
    ship_to_address2: input.address2,
    ship_to_city: input.city,
    ship_to_state: input.state,
    ship_to_postal_code: input.postal_code,
    ship_to_country: input.country,
    weight_kg: input.weight_kg,
    length_cm: input.length_cm,
    width_cm: input.width_cm,
    height_cm: input.height_cm,
    declared_value: input.declared_value,
    currency: input.currency,
    payment_type: input.payment_type,
    cod_amount: input.payment_type === "COD" ? input.cod_amount : null,
    courier_id: input.courier_id ?? null,
  };
}

/**
 * Save a new shipment (user session client, RLS applies), then book it with the courier or
 * start tracking its AWB (system client). Booking/tracking problems don't lose the shipment:
 * they come back as `warning` and can be retried from the shipment page.
 */
export async function createShipment(userDb: Db, system: Db, input: ShipmentInput, userId: string, source: "manual" | "spreadsheet" = "manual"): Promise<CreateOutcome> {
  const customerId = await upsertCustomer(userDb, input);
  const products = await productIds(userDb, input.items);
  const { data: shipment, error } = await userDb
    .from("shipments")
    .insert({
      ...shipmentRow(input),
      customer_id: customerId,
      awb: input.mode === "track" ? input.awb : null,
      created_by: userId,
      source,
      next_poll_at: input.mode === "track" ? new Date().toISOString() : null,
    })
    .select("id")
    .single();
  if (error) {
    if (/shipments_courier_awb_unique/.test(error.message)) throw new Error("A shipment with this AWB already exists for this courier.");
    throw new Error(`Saving the shipment failed: ${error.message}`);
  }
  if (input.items.length) {
    const { error: itemsError } = await userDb.from("shipment_items").insert(input.items.map((i) => ({ ...i, shipment_id: shipment.id, product_id: products.get(i.sku) ?? null })));
    if (itemsError) throw new Error(`Saving products failed: ${itemsError.message}`);
  }
  if (input.payment_type === "COD" && input.cod_amount) {
    await userDb.from("cod_records").insert({ shipment_id: shipment.id, amount: input.cod_amount, currency: input.currency });
  }

  const outcome: CreateOutcome = { id: shipment.id, awb: input.mode === "track" ? input.awb : null, booked: false, labelStored: false, tracked: false, warning: null };
  if (input.mode === "book") {
    const booked = await bookShipment(system, shipment.id, input);
    Object.assign(outcome, booked);
  } else if (input.mode === "track") {
    try {
      await refreshShipmentTracking(system, shipment.id);
      outcome.tracked = true;
    } catch (e) {
      outcome.warning = `Saved, but tracking couldn't be fetched yet: ${e instanceof Error ? e.message : String(e)}. The app keeps retrying.`;
    }
  }
  return outcome;
}

/** Book an existing (AWB-less) shipment with its courier's API and store the label. */
/**
 * Book a saved shipment through its courier's API and store the AWB and label. `opts.adapter`
 * overrides the configured adapter (e.g. Delhivery staging in test mode); `opts.courierOptions`
 * are merged over `input.courier_options` (e.g. the pickup address's warehouse ids).
 */
export async function bookShipment(
  system: Db,
  shipmentId: string,
  input?: ShipmentInput,
  opts: { adapter?: CarrierAdapter; courierOptions?: Record<string, unknown> } = {},
): Promise<Pick<CreateOutcome, "awb" | "booked" | "labelStored" | "warning">> {
  const { data: s } = await system
    .from("shipments")
    .select("*, items:shipment_items(sku, name, qty), courier:couriers(code, name, adapter_key, settings, is_enabled)")
    .eq("id", shipmentId)
    .single();
  if (!s) return { awb: null, booked: false, labelStored: false, warning: "Shipment not found." };
  if (s.awb) return { awb: s.awb, booked: false, labelStored: false, warning: "This shipment already has an AWB." };
  if (!s.courier || !findCourierDefinition(s.courier.adapter_key)) return { awb: null, booked: false, labelStored: false, warning: "Choose a courier first." };
  try {
    const adapter = opts.adapter ?? createConfiguredAdapter(s.courier.adapter_key, (s.courier.settings ?? {}) as Record<string, unknown>);
    if (!adapter.capabilities.createShipment) {
      return { awb: null, booked: false, labelStored: false, warning: `${s.courier.name} bookings can't be made through its API yet: book it in the ${s.courier.name} panel and add the AWB to this shipment.` };
    }
    const request: CreateShipmentInput = {
      orderNo: s.order_no,
      invoiceNo: s.invoice_no,
      shipTo: {
        name: s.ship_to_name ?? "",
        phone: s.ship_to_phone,
        email: s.ship_to_email,
        address1: s.ship_to_address1 ?? "",
        address2: s.ship_to_address2,
        city: s.ship_to_city ?? "",
        state: s.ship_to_state,
        postalCode: s.ship_to_postal_code ?? "",
        country: s.ship_to_country,
      },
      parcel: { weightKg: Number(s.weight_kg ?? 0.5), lengthCm: s.length_cm, widthCm: s.width_cm, heightCm: s.height_cm },
      declaredValue: Number(s.declared_value ?? 0),
      currency: s.currency,
      paymentType: s.payment_type,
      codAmount: s.cod_amount,
      items: (s.items ?? []).map((i) => ({ sku: i.sku, name: i.name, qty: i.qty })),
      courierOptions: { ...(input?.courier_options ?? {}), ...(opts.courierOptions ?? {}) },
    };
    const result = await adapter.createShipment(request);
    const now = new Date().toISOString();
    await system.from("shipments").update({ awb: result.awb, booked_via_api: true, edd: result.edd ?? s.edd, next_poll_at: now }).eq("id", shipmentId);

    let labelStored = false;
    let warning: string | null = null;
    if (result.labelUrl && /^https:\/\//.test(result.labelUrl)) {
      try {
        const res = await fetch(result.labelUrl, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const contentType = res.headers.get("content-type")?.split(";")[0] || "application/pdf";
        const path = `${shipmentId}/${result.awb}.${contentType.includes("pdf") ? "pdf" : "png"}`;
        const { error } = await system.storage.from("labels").upload(path, new Uint8Array(await res.arrayBuffer()), { contentType, upsert: true });
        if (error) throw new Error(error.message);
        await system.from("shipments").update({ label_path: path }).eq("id", shipmentId);
        labelStored = true;
      } catch (e) {
        warning = `Booked (AWB ${result.awb}), but the courier's label couldn't be downloaded: ${e instanceof Error ? e.message : String(e)}. The app's own label is available.`;
      }
    } else if (adapter.capabilities.label) {
      try {
        const label = await adapter.getLabel(result.awb);
        const path = `${shipmentId}/${result.awb}.${label.contentType.includes("pdf") ? "pdf" : "png"}`;
        const { error } = await system.storage.from("labels").upload(path, label.data, { contentType: label.contentType, upsert: true });
        if (!error) {
          await system.from("shipments").update({ label_path: path }).eq("id", shipmentId);
          labelStored = true;
        } else warning = `Booked, but the label couldn't be saved: ${error.message}`;
      } catch (e) {
        warning = `Booked (AWB ${result.awb}), but the courier's label isn't ready yet: ${e instanceof Error ? e.message : String(e)}. Download it later from the shipment page.`;
      }
    }
    return { awb: result.awb, booked: true, labelStored, warning };
  } catch (e) {
    return { awb: null, booked: false, labelStored: false, warning: `Saved, but booking with the courier failed: ${e instanceof Error ? e.message : String(e)}. Fix the details and use "Book with courier" on the shipment page.` };
  }
}

/** Update an existing shipment's details and replace its product lines. */
export async function updateShipment(userDb: Db, id: string, input: ShipmentInput, opts: { awbLocked: boolean }): Promise<void> {
  const products = await productIds(userDb, input.items);
  const { courier_id, ...rest } = shipmentRow(input);
  const row: Database["public"]["Tables"]["shipments"]["Update"] = opts.awbLocked
    ? rest
    : { ...rest, courier_id, awb: input.awb, ...(input.awb ? { next_poll_at: new Date().toISOString() } : {}) };
  const { error } = await userDb.from("shipments").update(row).eq("id", id);
  if (error) {
    if (/shipments_courier_awb_unique/.test(error.message)) throw new Error("A shipment with this AWB already exists for this courier.");
    throw new Error(`Saving failed: ${error.message}`);
  }
  await userDb.from("shipment_items").delete().eq("shipment_id", id);
  if (input.items.length) {
    const { error: itemsError } = await userDb.from("shipment_items").insert(input.items.map((i) => ({ ...i, shipment_id: id, product_id: products.get(i.sku) ?? null })));
    if (itemsError) throw new Error(`Saving products failed: ${itemsError.message}`);
  }
  if (input.payment_type === "COD" && input.cod_amount) {
    await userDb.from("cod_records").upsert({ shipment_id: id, amount: input.cod_amount, currency: input.currency }, { onConflict: "shipment_id" });
  }
}
