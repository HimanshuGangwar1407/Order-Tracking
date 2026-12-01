// Not marked server-only: used by cron routes and scripts with the system client.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, TablesUpdate } from "@/lib/supabase/database.types";

type Db = SupabaseClient<Database>;

/** One shipment as read from a courier account (listing, webhook, report file or AWB list). */
export interface ImportedShipment {
  awb: string | null;
  orderNo: string | null;
  invoiceNo?: string | null;
  customerName?: string | null;
  company?: string | null;
  phone?: string | null;
  email?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  /** ISO 3166-1 alpha-2; IN when unknown. */
  country?: string | null;
  items?: { sku: string; name: string; batchNo?: string | null; qty: number }[];
  weightKg?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  declaredValue?: number | null;
  currency?: string | null;
  paymentType?: "PREPAID" | "COD" | null;
  codAmount?: number | null;
  orderDate?: string | null;
  pickupDate?: string | null;
  edd?: string | null;
  /** The carrier that physically carries it, as the source names it (e.g. Shipway's "Delhivery"). */
  carrierName?: string | null;
  raw: unknown;
}

export type Source = "shipway" | "delhivery" | "ekart" | "report" | "awb_list";

export interface UpsertContext {
  source: Source;
  /** The courier whose tracking API follows this shipment. */
  courierId: string;
  /** Set when the shipment was booked through an aggregator (Shipway). */
  aggregatorCourierId?: string | null;
  aggregatorRef?: string | null;
  now?: Date;
}

export interface UpsertOutcome {
  id: string;
  created: boolean;
  /** AWB the shipment has after the upsert (for tracking right away). */
  awb: string | null;
}

const clean = (v: string | null | undefined) => {
  const t = typeof v === "string" ? v.trim() : v;
  return t ? t : null;
};
const normAwb = (v: string | null | undefined) => (clean(v) ? clean(v)!.replace(/\s+/g, "").toUpperCase() : null);
const country = (v: string | null | undefined) => {
  const c = clean(v)?.toUpperCase();
  if (!c) return "IN";
  if (/^[A-Z]{2}$/.test(c)) return c;
  return c === "INDIA" ? "IN" : "IN";
};

/** Shipment columns from an imported record (only the values the source actually has). */
export function shipmentFields(r: ImportedShipment): TablesUpdate<"shipments"> {
  const f: TablesUpdate<"shipments"> = {};
  const set = <K extends keyof TablesUpdate<"shipments">>(k: K, v: TablesUpdate<"shipments">[K] | null | undefined) => {
    if (v !== null && v !== undefined && v !== "") f[k] = v;
  };
  set("order_no", clean(r.orderNo));
  set("invoice_no", clean(r.invoiceNo));
  set("ship_to_name", clean(r.customerName));
  set("ship_to_phone", clean(r.phone));
  set("ship_to_email", clean(r.email));
  set("ship_to_address1", clean(r.address1));
  set("ship_to_address2", clean(r.address2));
  set("ship_to_city", clean(r.city));
  set("ship_to_state", clean(r.state));
  set("ship_to_postal_code", clean(r.postalCode));
  if (r.country) set("ship_to_country", country(r.country));
  set("weight_kg", r.weightKg && r.weightKg > 0 ? r.weightKg : null);
  set("length_cm", r.lengthCm && r.lengthCm > 0 ? r.lengthCm : null);
  set("width_cm", r.widthCm && r.widthCm > 0 ? r.widthCm : null);
  set("height_cm", r.heightCm && r.heightCm > 0 ? r.heightCm : null);
  set("declared_value", r.declaredValue !== null && r.declaredValue !== undefined && r.declaredValue >= 0 ? r.declaredValue : null);
  set("currency", clean(r.currency)?.toUpperCase().slice(0, 3) ?? null);
  if (r.paymentType) {
    f.payment_type = r.paymentType;
    if (r.paymentType === "COD") f.cod_amount = Math.max(0, r.codAmount ?? r.declaredValue ?? 0);
  }
  set("order_date", clean(r.orderDate));
  set("dispatched_at", clean(r.pickupDate));
  set("edd", clean(r.edd)?.slice(0, 10) ?? null);
  set("carrier_name", clean(r.carrierName));
  return f;
}

/** JSON with object keys sorted (Postgres jsonb reorders keys, so plain JSON.stringify can't compare). */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Record<string, unknown>)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * Records that are already stored exactly as the source sends them now (same order no., same AWB,
 * same raw payload, already linked to this aggregator): one query per page, so re-reading
 * unchanged orders every 15 minutes costs almost nothing. Returns the indexes to skip.
 */
export async function findUnchanged(db: Db, records: ImportedShipment[], aggregatorCourierId: string): Promise<Set<number>> {
  const orderNos = [...new Set(records.map((r) => clean(r.orderNo)).filter((v): v is string => Boolean(v)))];
  const skip = new Set<number>();
  if (!orderNos.length) return skip;
  const { data } = await db
    .from("shipments")
    .select("order_no, awb, raw_import")
    .eq("is_demo", false)
    .eq("aggregator_courier_id", aggregatorCourierId)
    .in("order_no", orderNos);
  const stored = new Map((data ?? []).map((s) => [`${s.order_no}|${normAwb(s.awb) ?? ""}`, stableJson(s.raw_import)]));
  records.forEach((r, i) => {
    const key = `${clean(r.orderNo)}|${normAwb(r.awb) ?? ""}`;
    if (stored.has(key) && stored.get(key) === stableJson(r.raw)) skip.add(i);
  });
  return skip;
}

/** Find the shipment this record is: same AWB (any courier), else same order no. from the same source/courier. */
async function findExisting(db: Db, r: ImportedShipment, ctx: UpsertContext) {
  const awb = normAwb(r.awb);
  if (awb) {
    const { data } = await db.from("shipments").select("id, courier_id, awb, source, is_demo").ilike("awb", awb).eq("is_demo", false).limit(1);
    if (data?.[0]) return data[0];
  }
  const orderNo = clean(r.orderNo);
  if (orderNo) {
    const couriers = [ctx.courierId, ctx.aggregatorCourierId].filter((c): c is string => Boolean(c));
    let q = db.from("shipments").select("id, courier_id, awb, source, is_demo").eq("order_no", orderNo).eq("is_demo", false);
    q = ctx.aggregatorCourierId ? q.or(`aggregator_courier_id.eq.${ctx.aggregatorCourierId},courier_id.in.(${couriers.join(",")})`) : q.eq("courier_id", ctx.courierId);
    // Only adopt an AWB-less record (an order seen before its AWB was assigned), or the same AWB.
    const { data } = await q.limit(5);
    const match = (data ?? []).find((s) => !s.awb || normAwb(s.awb) === awb);
    if (match) return match;
  }
  return null;
}

async function customerId(db: Db, r: ImportedShipment): Promise<string | null> {
  const name = clean(r.company) ?? clean(r.customerName);
  if (!name) return null;
  const phone = clean(r.phone);
  let q = db.from("customers").select("id").eq("is_demo", false).limit(1);
  q = phone ? q.eq("phone", phone) : q.ilike("name", name);
  const { data } = await q.maybeSingle();
  if (data) return data.id;
  const { data: created } = await db.from("customers").insert({ name, company: clean(r.company), phone, email: clean(r.email) }).select("id").single();
  return created?.id ?? null;
}

async function addItems(db: Db, shipmentId: string, items: NonNullable<ImportedShipment["items"]>) {
  const { count } = await db.from("shipment_items").select("id", { count: "exact", head: true }).eq("shipment_id", shipmentId);
  if (count || !items.length) return;
  const skus = [...new Set(items.map((i) => i.sku))];
  const { data: known } = await db.from("products").select("id, sku").in("sku", skus);
  const ids = new Map((known ?? []).map((p) => [p.sku, p.id]));
  const missing = skus.filter((s) => !ids.has(s)).map((sku) => ({ sku, name: items.find((i) => i.sku === sku)!.name }));
  if (missing.length) {
    const { data: created } = await db.from("products").upsert(missing, { onConflict: "sku", ignoreDuplicates: true }).select("id, sku");
    for (const p of created ?? []) ids.set(p.sku, p.id);
  }
  await db.from("shipment_items").insert(items.map((i) => ({ shipment_id: shipmentId, sku: i.sku, name: i.name, batch_no: i.batchNo ?? null, qty: Math.max(1, Math.round(i.qty)), product_id: ids.get(i.sku) ?? null })));
}

/**
 * Create or update one imported shipment. Never creates duplicates: the same AWB (from any
 * courier or source) or the same AWB-less order updates the existing row. Existing values are
 * only replaced by values the source actually has; demo rows are never touched.
 */
export async function upsertImported(db: Db, r: ImportedShipment, ctx: UpsertContext): Promise<UpsertOutcome | null> {
  const awb = clean(r.awb) ? clean(r.awb)!.replace(/\s+/g, "") : null;
  const orderNo = clean(r.orderNo) ?? awb;
  if (!awb && !orderNo) return null;
  const now = (ctx.now ?? new Date()).toISOString();
  const fields = shipmentFields({ ...r, orderNo });
  const existing = await findExisting(db, { ...r, awb }, ctx);
  const raw = (r.raw ?? null) as Json;

  if (existing) {
    const update: TablesUpdate<"shipments"> = { ...fields, raw_import: raw, imported_at: now };
    if (awb && !existing.awb) {
      update.awb = awb;
      update.next_poll_at = now;
    }
    // Keep the courier that already tracks it; just link the aggregator.
    if (ctx.aggregatorCourierId) {
      update.aggregator_courier_id = ctx.aggregatorCourierId;
      if (ctx.aggregatorRef) update.aggregator_ref = ctx.aggregatorRef;
    }
    if (existing.source === "manual" || existing.source === "awb_list") update.source = ctx.source;
    const { error } = await db.from("shipments").update(update).eq("id", existing.id);
    if (error) throw new Error(`Updating ${awb ?? orderNo}: ${error.message}`);
    if (r.items?.length) await addItems(db, existing.id, r.items);
    return { id: existing.id, created: false, awb: update.awb ?? existing.awb };
  }

  const { data, error } = await db
    .from("shipments")
    .insert({
      ...fields,
      order_no: orderNo!,
      awb,
      ship_to_country: fields.ship_to_country ?? "IN",
      courier_id: ctx.courierId,
      aggregator_courier_id: ctx.aggregatorCourierId ?? null,
      aggregator_ref: ctx.aggregatorRef ?? null,
      customer_id: await customerId(db, r),
      source: ctx.source,
      is_demo: false,
      raw_import: raw,
      imported_at: now,
      next_poll_at: awb ? now : null,
    })
    .select("id")
    .single();
  if (error) {
    // Lost a race with another import of the same AWB: treat as an update next time.
    if (/shipments_courier_awb_unique/.test(error.message)) return null;
    throw new Error(`Saving ${awb ?? orderNo}: ${error.message}`);
  }
  if (r.items?.length) await addItems(db, data.id, r.items);
  if (fields.payment_type === "COD") {
    await db.from("cod_records").upsert({ shipment_id: data.id, amount: fields.cod_amount ?? 0, currency: fields.currency ?? "INR" }, { onConflict: "shipment_id", ignoreDuplicates: true });
  }
  return { id: data.id, created: true, awb };
}
