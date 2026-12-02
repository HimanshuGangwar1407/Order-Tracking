import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { findCourierDefinition } from "@/lib/couriers/registry";
import { getCourierEnvStatus, readCourierCredentials } from "@/lib/couriers/env";
import { fetchShipwayOrdersPage, SHIPWAY_ORDERS_PAGE_SIZE, type ShipwayOrder } from "@/lib/couriers/shipway/orders";
import { findUnchanged, upsertImported, type ImportedShipment } from "./record";

/**
 * Shipway order import (GET /api/getorders: date range + page, 100 orders per page).
 *
 * - Backfill: the first runs walk back over the last N days (Settings → import_backfill_days,
 *   default 90) in 7-day windows; progress is saved in couriers.settings.import_state so each
 *   15-minute run continues where the last one stopped (no function call runs too long).
 * - Ongoing: every run re-reads the last 3 days, so new orders and newly assigned AWBs arrive.
 * - Re-sweep: every run also re-reads one older 7-day window, walking back over the last 45 days
 *   (a full pass about every 1.5 hours). Shipway filters by order date, and orders often reach
 *   Shipway days after they were placed (store sync, manual entry): without this they were missed.
 * - Orders carried by Delhivery or Ekart are tracked through that carrier's own API (when it's
 *   connected) and linked to Shipway as the aggregator; others are tracked through Shipway.
 */
type Db = SupabaseClient<Database>;

const DAY = 86_400_000;
const WINDOW_DAYS = 7;
const RECENT_DAYS = 3;
const MAX_PAGES_PER_WINDOW = 50;
const SWEEP_DAYS = 45;

export interface ImportState {
  backfill_target?: string; // oldest date to reach (yyyy-mm-dd)
  backfill_cursor?: string; // backfill has covered [cursor, today]
  backfill_page?: number; // next page inside the current backfill window
  backfill_done?: boolean;
  sweep_cursor?: string; // the re-sweep reads the window ending here next
}

export interface ShipwayImportResult {
  configured: boolean;
  pages: number;
  seen: number;
  imported: number;
  updated: number;
  /** Already stored exactly as Shipway sends them (nothing written). */
  unchanged: number;
  skipped: number;
  invalid: number;
  backfillDone: boolean;
  backfillCursor: string | null;
  createdIds: { id: string; awb: string | null }[];
  errors: string[];
}

/** yyyy-mm-dd in India, `offsetDays` from `now`. */
export function istDate(now: Date, offsetDays: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now.getTime() + offsetDays * DAY));
}
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

const num = (v: string | null | undefined) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const pick = (a: string | null | undefined, b: string | null | undefined) => (a?.trim() ? a.trim() : b?.trim() ? b.trim() : null);

/** Shipway order → imported shipment (every field the listing has). Pure: unit-tested. */
export function shipwayOrderToImport(o: ShipwayOrder): ImportedShipment {
  const name = [o.s_firstname, o.s_lastname].map((v) => v?.trim()).filter(Boolean).join(" ") || [o.b_firstname, o.b_lastname].map((v) => v?.trim()).filter(Boolean).join(" ") || null;
  const total = num(o.order_total);
  const isCod = /\bcod\b|cash on delivery|^c$/i.test(o.payment_method ?? "");
  const grams = num(o.weight);
  const awb = o.tracking_number?.trim();
  return {
    awb: awb && awb !== "0" ? awb : null,
    orderNo: o.order_id,
    invoiceNo: o.invoice_number ?? null,
    customerName: name,
    phone: pick(o.s_phone, o.b_phone),
    email: o.email ?? null,
    address1: pick(o.s_address, o.b_address),
    address2: pick(o.s_address_2, o.b_address_2),
    city: pick(o.s_city, o.b_city),
    state: pick(o.s_state, o.b_state),
    postalCode: pick(o.s_zipcode, o.b_zipcode),
    country: pick(o.s_country, o.b_country),
    // product_quantity is the documented quantity field; the listing's examples omit it (qty 1 then).
    items: (o.products ?? [])
      .filter((p) => p.product_code?.trim() || p.product?.trim())
      .map((p) => ({ sku: (p.product_code ?? p.product ?? "").trim(), name: (p.product ?? p.product_code ?? "").trim(), qty: Math.max(1, Math.round(num(p.product_quantity) ?? 1)) })),
    weightKg: grams && grams > 0 ? Math.round(grams) / 1000 : null,
    lengthCm: num(o.box_length),
    widthCm: num(o.box_breadth),
    heightCm: num(o.box_height),
    declaredValue: total,
    currency: "INR",
    paymentType: isCod ? "COD" : "PREPAID",
    codAmount: isCod ? total : null,
    orderDate: o.order_date ? `${o.order_date.replace(" ", "T")}+05:30` : null,
    carrierName: o.name ?? o.carrier_title ?? null,
    raw: o,
  };
}

/** Which of our couriers physically carries it (to track via its own API), from Shipway's carrier name. */
export function carrierCode(name: string | null | undefined): "delhivery" | "ekart" | null {
  const n = (name ?? "").toLowerCase();
  if (/delhivery/.test(n)) return "delhivery";
  if (/ekart/.test(n)) return "ekart";
  return null;
}

/**
 * The next re-sweep window: 7 days ending at the cursor, walking back from the start of the
 * recent window to SWEEP_DAYS ago, then starting again.
 */
export function sweepWindow(cursor: string | undefined, now: Date, days = SWEEP_DAYS): { from: string; to: string; next: string } {
  const start = istDate(now, -RECENT_DAYS);
  const oldest = istDate(now, -days);
  const to = cursor && cursor > oldest && cursor <= start ? cursor : start;
  const from = addDays(to, -WINDOW_DAYS) < oldest ? oldest : addDays(to, -WINDOW_DAYS);
  return { from, to, next: from <= oldest ? start : from };
}

export async function importShipway(
  db: Db,
  opts: {
    now?: Date;
    budgetMs?: number;
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    /** false: only the recent window (tests / smoke). */
    backfill?: boolean;
    /** false: don't save import progress on the courier (tests / smoke). */
    persistState?: boolean;
  } = {},
): Promise<ShipwayImportResult> {
  const started = Date.now();
  const now = opts.now ?? new Date();
  const budget = opts.budgetMs ?? 35_000;
  const out: ShipwayImportResult = { configured: false, pages: 0, seen: 0, imported: 0, updated: 0, unchanged: 0, skipped: 0, invalid: 0, backfillDone: false, backfillCursor: null, createdIds: [], errors: [] };
  const def = findCourierDefinition("shipway");
  const env = opts.env ?? process.env;
  if (!def || !getCourierEnvStatus(def, env).configured) return out;

  const { data: couriers } = await db.from("couriers").select("id, code, adapter_key, is_enabled, settings").in("adapter_key", ["shipway", "delhivery", "ekart"]);
  const shipway = couriers?.find((c) => c.adapter_key === "shipway");
  if (!shipway?.is_enabled) return out;
  out.configured = true;
  const carriers = new Map((couriers ?? []).filter((c) => c.is_enabled && c.adapter_key !== "shipway").map((c) => [c.adapter_key, c.id]));
  const settings = (shipway.settings ?? {}) as Record<string, unknown>;
  const state: ImportState = { ...((settings.import_state ?? {}) as ImportState) };
  const credentials = readCourierCredentials(def, env);

  const { data: app } = await db.from("app_settings").select("import_backfill_days").maybeSingle();
  const target = istDate(now, -(app?.import_backfill_days ?? 90));
  if (state.backfill_target && target < state.backfill_target) state.backfill_done = false; // period was extended
  state.backfill_target = target;

  const saveState = async () => {
    if (opts.persistState === false) return;
    await db.from("couriers").update({ settings: { ...settings, import_state: state } as unknown as NonNullable<Json> }).eq("id", shipway.id);
  };
  const outOfTime = () => Date.now() - started > budget;

  /** Read one window page by page; returns false when it stopped early (time). */
  const readWindow = async (from: string, to: string, firstPage: number, onPage?: (page: number) => Promise<void>) => {
    for (let page = firstPage; page < firstPage + MAX_PAGES_PER_WINDOW; page++) {
      if (outOfTime()) return { complete: false, nextPage: page };
      const result = await fetchShipwayOrdersPage(credentials, { dateFrom: from, dateTo: to, page }, { fetch: opts.fetch });
      out.pages++;
      out.seen += result.orders.length;
      out.invalid += result.invalid;
      const records = result.orders.map(shipwayOrderToImport);
      const unchanged = await findUnchanged(db, records, shipway.id);
      for (const [i, order] of result.orders.entries()) {
        if (unchanged.has(i)) {
          out.unchanged++;
          continue;
        }
        // Out of time mid-page: stop; this page is read again next run (saving is idempotent).
        if (outOfTime()) return { complete: false, nextPage: page };
        const rec = records[i]!;
        const carrier = carrierCode(rec.carrierName);
        const trackingCourier = (carrier && carriers.get(carrier)) || shipway.id;
        try {
          const r = await upsertImported(db, rec, { source: "shipway", courierId: trackingCourier, aggregatorCourierId: shipway.id, aggregatorRef: order.order_id, now });
          if (!r) out.skipped++;
          else if (r.created) {
            out.imported++;
            out.createdIds.push({ id: r.id, awb: r.awb });
          } else out.updated++;
        } catch (e) {
          out.errors.push(e instanceof Error ? e.message : String(e));
        }
      }
      await onPage?.(page + 1);
      if (result.orders.length + result.invalid < SHIPWAY_ORDERS_PAGE_SIZE) return { complete: true, nextPage: page + 1 };
    }
    return { complete: true, nextPage: firstPage + MAX_PAGES_PER_WINDOW };
  };

  try {
    // 1) Recent orders (new ones, newly assigned AWBs, status changes).
    await readWindow(istDate(now, -RECENT_DAYS), istDate(now, 1), 1);
    // 2) Re-sweep one older window (orders that reached Shipway late, with an older order date).
    if (opts.backfill !== false && !outOfTime()) {
      const w = sweepWindow(state.sweep_cursor, now);
      const r = await readWindow(w.from, w.to, 1);
      if (r.complete) {
        state.sweep_cursor = w.next;
        await saveState();
      }
    }
    // 3) Backfill, a window at a time, resumable.
    while (opts.backfill !== false && !state.backfill_done && !outOfTime()) {
      const cursor = state.backfill_cursor ?? istDate(now, -RECENT_DAYS);
      if (cursor <= target) {
        state.backfill_done = true;
        break;
      }
      const from = addDays(cursor, -WINDOW_DAYS) < target ? target : addDays(cursor, -WINDOW_DAYS);
      const r = await readWindow(from, cursor, state.backfill_page ?? 1, async (next) => {
        state.backfill_page = next;
        await saveState();
      });
      if (!r.complete) break;
      state.backfill_cursor = from;
      state.backfill_page = 1;
      if (from <= target) state.backfill_done = true;
      await saveState();
    }
  } catch (e) {
    out.errors.push(e instanceof Error ? e.message : String(e));
  }
  await saveState();
  out.backfillDone = Boolean(state.backfill_done);
  out.backfillCursor = state.backfill_cursor ?? null;
  return out;
}
