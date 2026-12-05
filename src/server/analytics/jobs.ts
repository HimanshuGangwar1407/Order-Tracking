import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { getCourierEnvStatus } from "@/lib/couriers/env";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import { refreshShipmentTracking } from "@/server/tracking/ingest";
import { findDuplicates, matchShipments, normAwb, type Link, type MatchOrder, type MatchShipment } from "./matching";

type Db = SupabaseClient<Database>;

async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 500_000; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Shipments and Shopify orders in the shape the matcher needs (real data only, never demo). */
export async function loadMatchInputs(db: Db): Promise<{ ships: MatchShipment[]; orders: MatchOrder[]; links: Link[] }> {
  const [ships, orders, links] = await Promise.all([
    all((a, b) => db.from("shipments").select("id, awb, order_no, ship_to_phone, ship_to_postal_code, shipment_date, cod_amount, declared_value, payment_type, current_status, source, created_at").eq("is_demo", false).order("id").range(a, b)),
    all((a, b) => db.from("shopify_orders").select("id, order_number, shopify_id, fulfillment_awbs, phone, postal_code, ordered_at, total, original_total, is_test").order("id").range(a, b)),
    all((a, b) => db.from("order_links").select("shipment_id, shopify_order_id, method, status, manual").order("shipment_id").range(a, b)),
  ]);
  return {
    ships: ships.map((s) => ({
      id: s.id,
      awb: s.awb,
      orderNo: s.order_no,
      phone: s.ship_to_phone,
      pin: s.ship_to_postal_code,
      shippedAt: s.shipment_date ?? s.created_at,
      value: s.payment_type === "COD" && s.cod_amount !== null ? Number(s.cod_amount) : s.declared_value !== null ? Number(s.declared_value) : null,
      cancelled: s.current_status === "CANCELLED",
      source: s.source,
      createdAt: s.created_at,
    })),
    orders: orders.map((o) => ({ id: o.id, orderNumber: o.order_number, shopifyId: Number(o.shopify_id), awbs: o.fulfillment_awbs ?? [], phone: o.phone, pin: o.postal_code, orderedAt: o.ordered_at, total: Number(o.original_total ?? o.total), test: o.is_test })),
    links: links.map((l) => ({ shipmentId: l.shipment_id, orderId: l.shopify_order_id, method: l.method as Link["method"], status: l.status as Link["status"], manual: l.manual })),
  };
}

export interface MatchRun {
  shipments: number;
  matched: number;
  probable: number;
  unmatched: number;
  manual: number;
  duplicates: number;
}

/** Match every real shipment to its Shopify order and save the links (manual ones untouched). Idempotent. */
export async function runMatching(db: Db): Promise<MatchRun> {
  const { ships, orders, links } = await loadMatchInputs(db);
  const next = matchShipments(ships, orders, links);
  const auto = next.filter((l) => !l.manual);
  for (let i = 0; i < auto.length; i += 500) {
    const { error } = await db.from("order_links").upsert(
      auto.slice(i, i + 500).map((l) => ({ shipment_id: l.shipmentId, shopify_order_id: l.orderId, method: l.method, status: l.status, manual: false })),
      { onConflict: "shipment_id" },
    );
    if (error) throw new Error(`Saving matches: ${error.message}`);
  }
  // Automatic links that no longer apply (e.g. the order number changed) go; manual ones stay.
  const keep = new Set(next.map((l) => l.shipmentId));
  const stale = links.filter((l) => !l.manual && !keep.has(l.shipmentId)).map((l) => l.shipmentId);
  for (let i = 0; i < stale.length; i += 300) await db.from("order_links").delete().in("shipment_id", stale.slice(i, i + 300)).eq("manual", false);
  const active = ships.filter((s) => !s.cancelled);
  const linked = new Map(next.filter((l) => l.status !== "REJECTED").map((l) => [l.shipmentId, l]));
  return {
    shipments: active.length,
    matched: active.filter((s) => linked.get(s.id)?.status === "CONFIRMED").length,
    probable: active.filter((s) => linked.get(s.id)?.status === "PROBABLE").length,
    unmatched: active.filter((s) => !linked.has(s.id)).length,
    manual: next.filter((l) => l.manual).length,
    duplicates: findDuplicates(ships, next, orders).length,
  };
}

/** The courier app a Shopify fulfillment's carrier name points at (connected couriers that track by AWB). */
export function adapterForCarrier(company: string | null): "delhivery" | "ekart" | null {
  if (!company) return null;
  if (/delhivery/i.test(company)) return "delhivery";
  if (/ekart/i.test(company)) return "ekart";
  return null;
}

export interface DiscoverRun {
  checked: number;
  added: number;
  notConnected: number;
  notFound: string[];
  remaining: number;
}

/**
 * Shipments that exist only on Shopify fulfillments (booked directly in Delhivery One / Ekart): add
 * each AWB the app doesn't have yet (under any courier), after checking that the courier's tracking
 * knows it. Read-only at the courier. Small batches against a time budget; safe to run again.
 */
export async function discoverFulfillmentShipments(db: Db, opts: { budgetMs?: number; skip?: Set<string> } = {}): Promise<DiscoverRun> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 25_000;
  const out: DiscoverRun = { checked: 0, added: 0, notConnected: 0, notFound: [], remaining: 0 };
  const [orders, ships, { data: couriers }] = await Promise.all([
    all((a, b) => db.from("shopify_orders").select("name, fulfillment_tracking, is_test, cancelled_at").order("id").range(a, b)),
    all((a, b) => db.from("shipments").select("awb").not("awb", "is", null).order("id").range(a, b)),
    db.from("couriers").select("id, adapter_key, is_enabled, settings"),
  ]);
  const known = new Set(ships.map((s) => normAwb(s.awb)));
  const courierFor = (key: string) => {
    const c = (couriers ?? []).find((x) => x.adapter_key === key && x.is_enabled);
    const def = c ? findCourierDefinition(key) : null;
    return c && def && getCourierEnvStatus(def).configured ? c : null;
  };
  const todo: { order: string; awb: string; at: string | null; key: "delhivery" | "ekart" }[] = [];
  for (const o of orders) {
    if (o.is_test) continue;
    for (const t of (o.fulfillment_tracking ?? []) as { awb: string; company: string | null; at: string | null }[]) {
      if (known.has(normAwb(t.awb)) || opts.skip?.has(normAwb(t.awb))) continue;
      const key = adapterForCarrier(t.company);
      if (!key || !courierFor(key)) {
        out.notConnected++;
        continue;
      }
      known.add(normAwb(t.awb));
      todo.push({ order: o.name, awb: t.awb, at: t.at, key });
    }
  }
  for (const t of todo) {
    if (Date.now() - started > budget) {
      out.remaining++;
      continue;
    }
    out.checked++;
    const courier = courierFor(t.key)!;
    try {
      // The courier must know the AWB (one read-only tracking call) before it is added.
      await createConfiguredAdapter(t.key, (courier.settings ?? {}) as Record<string, unknown>).getTracking({ awb: t.awb });
    } catch {
      out.notFound.push(normAwb(t.awb));
      continue;
    }
    const { data: s, error } = await db
      .from("shipments")
      .insert({ courier_id: courier.id, awb: t.awb, order_no: t.order, ship_to_country: "IN", source: "fulfillment", order_date: t.at ?? new Date().toISOString(), next_poll_at: new Date().toISOString() })
      .select("id")
      .single();
    if (error || !s) {
      out.notFound.push(`${t.order} ${t.awb}: ${error?.message ?? "not saved"}`);
      continue;
    }
    out.added++;
    // Status, consignee, invoice value and COD amount from the courier.
    await refreshShipmentTracking(db, s.id).catch(() => undefined);
  }
  return out;
}
