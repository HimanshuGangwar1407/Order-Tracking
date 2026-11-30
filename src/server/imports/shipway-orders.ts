import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, TablesInsert } from "@/lib/supabase/database.types";
import { findCourierDefinition } from "@/lib/couriers/registry";
import { getCourierEnvStatus, readCourierCredentials } from "@/lib/couriers/env";
import { fetchShipwayOrdersPage, SHIPWAY_ORDERS_PAGE_SIZE, type ShipwayOrder } from "@/lib/couriers/shipway/orders";

/**
 * Import Shipway orders as shipments, so everything booked in Shipway is tracked here without
 * typing it in. Runs from pg_cron (`/api/cron/sync-shipway-orders`, every 15 minutes) and
 * locally via `npm run cron:sync-shipway`.
 *
 * - Only orders with a tracking number (AWB) and created in the last `days` days are imported.
 * - Existing shipments (same courier + AWB) are left alone: tracking keeps them current.
 * - New shipments get `next_poll_at = now`, so the next tracking poll fetches their status.
 * - Idempotent and safe to run twice; stops paging when the time budget runs out.
 */
type Db = SupabaseClient<Database>;

export const SYNC_DAYS = 30;
const MAX_PAGES = 20;
const DEFAULT_BUDGET_MS = 25_000;

export type ShipmentInsert = TablesInsert<"shipments">;
export type ItemInsert = Omit<TablesInsert<"shipment_items">, "shipment_id">;

export type MappedOrder = { ok: true; shipment: Omit<ShipmentInsert, "courier_id">; items: ItemInsert[] } | { ok: false; reason: string };

/** Shipway order → shipment row. Pure, so it's unit-tested without a database. */
export function mapShipwayOrder(order: ShipwayOrder): MappedOrder {
  const awb = order.tracking_number?.trim();
  if (!awb || awb === "0") return { ok: false, reason: "no tracking number yet" };

  const pick = (s: string | null | undefined, b: string | null | undefined) => (s?.trim() ? s.trim() : b?.trim() ? b.trim() : null);
  const name = [order.s_firstname, order.s_lastname].map((v) => v?.trim()).filter(Boolean).join(" ") ||
    [order.b_firstname, order.b_lastname].map((v) => v?.trim()).filter(Boolean).join(" ");
  const address1 = pick(order.s_address, order.b_address);
  const city = pick(order.s_city, order.b_city);
  const postal = pick(order.s_zipcode, order.b_zipcode);
  if (!name || !address1 || !city || !postal) return { ok: false, reason: "incomplete delivery address" };

  const countryRaw = pick(order.s_country, order.b_country)?.toUpperCase() ?? "IN";
  const country = /^[A-Z]{2}$/.test(countryRaw) ? countryRaw : "IN";
  const total = toNumber(order.order_total);
  const isCod = /\bcod\b|cash on delivery/i.test(order.payment_method ?? "");
  const grams = toNumber(order.weight);

  const items: ItemInsert[] = [];
  for (const p of order.products ?? []) {
    const qty = toNumber(p.product_quantity);
    const sku = p.product_code?.trim();
    // Quantity is only documented as product_quantity: without it, don't guess one.
    if (!sku || !qty || qty <= 0 || !Number.isInteger(qty)) continue;
    items.push({ sku, name: p.product?.trim() || sku, qty });
  }

  return {
    ok: true,
    shipment: {
      order_no: order.order_id,
      invoice_no: order.invoice_number?.trim() || null,
      awb,
      ship_to_name: name,
      ship_to_phone: pick(order.s_phone, order.b_phone),
      ship_to_email: order.email?.trim() || null,
      ship_to_address1: address1,
      ship_to_address2: pick(order.s_address_2, order.b_address_2),
      ship_to_city: city,
      ship_to_state: pick(order.s_state, order.b_state),
      ship_to_postal_code: postal,
      ship_to_country: country,
      weight_kg: grams && grams > 0 ? Math.round(grams) / 1000 : null,
      length_cm: positive(order.box_length),
      width_cm: positive(order.box_breadth),
      height_cm: positive(order.box_height),
      declared_value: total !== null && total >= 0 ? total : null,
      currency: "INR",
      payment_type: isCod ? "COD" : "PREPAID",
      cod_amount: isCod ? Math.max(0, total ?? 0) : null,
    },
    items,
  };
}

export interface SyncSummary {
  configured: boolean;
  pages: number;
  seen: number;
  imported: number;
  existing: number;
  skipped: Record<string, number>;
  invalid: number;
  stoppedEarly: boolean;
}

export interface SyncOptions {
  now?: Date;
  days?: number;
  budgetMs?: number;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
}

export async function syncShipwayOrders(db: Db, options: SyncOptions = {}): Promise<SyncSummary> {
  const started = Date.now();
  const now = options.now ?? new Date();
  const budget = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const summary: SyncSummary = { configured: false, pages: 0, seen: 0, imported: 0, existing: 0, skipped: {}, invalid: 0, stoppedEarly: false };

  const def = findCourierDefinition("shipway");
  const env = options.env ?? process.env;
  if (!def || !getCourierEnvStatus(def, env).configured) return summary;

  const { data: courier, error } = await db
    .from("couriers")
    .select("id, is_enabled")
    .eq("adapter_key", "shipway")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Loading Shipway courier failed: ${error.message}`);
  if (!courier || !courier.is_enabled) return summary;
  summary.configured = true;

  const credentials = readCourierCredentials(def, env);
  const range = { dateFrom: istDate(now, -(options.days ?? SYNC_DAYS)), dateTo: istDate(now, 1) };

  for (let page = 1; page <= MAX_PAGES; page++) {
    if (Date.now() - started > budget) {
      summary.stoppedEarly = true;
      break;
    }
    const result = await fetchShipwayOrdersPage(credentials, { ...range, page }, { fetch: options.fetch });
    summary.pages++;
    summary.seen += result.orders.length;
    summary.invalid += result.invalid;

    const rows: { shipment: ShipmentInsert; items: ItemInsert[] }[] = [];
    for (const order of result.orders) {
      const mapped = mapShipwayOrder(order);
      if (!mapped.ok) {
        summary.skipped[mapped.reason] = (summary.skipped[mapped.reason] ?? 0) + 1;
        continue;
      }
      if (rows.some((r) => r.shipment.awb === mapped.shipment.awb)) continue; // same AWB twice on a page
      rows.push({ shipment: { ...mapped.shipment, courier_id: courier.id, next_poll_at: now.toISOString() }, items: mapped.items });
    }

    if (rows.length > 0) {
      const { data: inserted, error: insertError } = await db
        .from("shipments")
        .upsert(
          rows.map((r) => r.shipment),
          { onConflict: "courier_id,awb", ignoreDuplicates: true },
        )
        .select("id, awb");
      if (insertError) throw new Error(`Importing Shipway orders failed: ${insertError.message}`);
      summary.imported += inserted?.length ?? 0;
      summary.existing += rows.length - (inserted?.length ?? 0);

      const items = (inserted ?? []).flatMap((s) => (rows.find((r) => r.shipment.awb === s.awb)?.items ?? []).map((i) => ({ ...i, shipment_id: s.id })));
      if (items.length > 0) {
        const { error: itemsError } = await db.from("shipment_items").insert(items);
        if (itemsError) throw new Error(`Importing Shipway order items failed: ${itemsError.message}`);
      }
    }

    if (result.orders.length + result.invalid < SHIPWAY_ORDERS_PAGE_SIZE) break; // last page
  }
  return summary;
}

/** yyyy-mm-dd in India, `offsetDays` from `now`. */
export function istDate(now: Date, offsetDays: number): string {
  const shifted = new Date(now.getTime() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(shifted);
}

function toNumber(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function positive(value: string | null | undefined): number | null {
  const n = toNumber(value);
  return n !== null && n > 0 ? n : null;
}
