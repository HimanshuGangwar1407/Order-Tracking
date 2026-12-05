import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { can, type Role } from "@/lib/permissions";
import { carriedBy } from "@/lib/couriers/carrier";
import { normalise } from "./address";
import { findDuplicates, type Link } from "./matching";
import { loadMatchInputs } from "./jobs";
import { buildOrders, DEFAULT_CHARGE_SETTINGS, type Basis, type ChargeSettings, type ItemLine, type LinkIn, type OrderUnit, type ShipmentIn, type WebOrderIn } from "./model";

type Db = SupabaseClient<Database>;

/** Delivery and selling charges: Admin and Management, Sales only when Settings allows it. */
export function canSeeCosts(role: Role, salesCanSeeCosts: boolean): boolean {
  return can(role, "analytics.costs") || (role === "sales" && salesCanSeeCosts);
}

/** Gateway / Shopify fees, GST on charges and the delivery-cost alert limit (Settings → Analytics). */
export async function loadChargeSettings(system: Db): Promise<ChargeSettings> {
  const { data } = await system.from("app_settings").select("gateway_fee_percent, gateway_fixed_fee, shopify_fee_percent, charges_gst_percent, delivery_cost_alert_percent").maybeSingle();
  if (!data) return DEFAULT_CHARGE_SETTINGS;
  return { gatewayFeePercent: Number(data.gateway_fee_percent), gatewayFixedFee: Number(data.gateway_fixed_fee), shopifyFeePercent: Number(data.shopify_fee_percent), gstPercent: Number(data.charges_gst_percent), alertPercent: Number(data.delivery_cost_alert_percent) };
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const r2 = (n: number) => Math.round(n * 100) / 100;
export const istDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
/** Couriers whose rate APIs return prices that include GST (Delhivery: "incl. GST"; Ekart: total incl. tax). */
const GST_INCLUSIVE_RATES = new Set(["delhivery", "ekart"]);
const productKey = (sku: string | null, title: string) => (sku?.trim() ? `sku:${sku.trim().toLowerCase()}` : `t:${normalise(title)}`);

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
async function inChunks<T>(ids: string[], page: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await page(ids.slice(i, i + 300));
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
  }
  return out;
}

export interface AnalyticsData {
  units: OrderUnit[];
  settings: ChargeSettings;
  /** First order date with data (no comparison before it). */
  dataStart: string | null;
}

/**
 * Every order with its delivery data (service role: the caller checked the user may see analytics).
 * demo: the demo shipments only (all Direct; demo data has no Shopify orders).
 */
export async function loadAnalytics(system: Db, opts: { demo?: boolean } = {}): Promise<AnalyticsData> {
  const settings = await loadChargeSettings(system);
  const { data: couriers } = await system.from("couriers").select("id, name, adapter_key");
  const courier = (id: string | null) => (id ? (couriers ?? []).find((c) => c.id === id) : undefined);

  const ships = await all((a, b) =>
    system
      .from("shipments")
      .select("id, awb, order_no, courier_id, aggregator_courier_id, carrier_name, shipment_date, created_at, current_status, weight_kg, payment_type, declared_value, cod_amount, ship_to_name, ship_to_phone, ship_to_address1, ship_to_address2, ship_to_city, ship_to_state, ship_to_postal_code")
      .eq("is_demo", Boolean(opts.demo))
      .order("id")
      .range(a, b),
  );
  const ids = ships.map((s) => s.id);
  const [charges, items, rtos, mappings] = await Promise.all([
    inChunks(ids, (c) => system.from("shipment_charges").select("shipment_id, kind, basis, amount").in("shipment_id", c)),
    inChunks(ids, (c) => system.from("shipment_items").select("shipment_id, sku, name, qty").in("shipment_id", c)),
    inChunks(ids, (c) => system.from("rto_records").select("shipment_id, reason_code, reason").in("shipment_id", c)),
    all((a, b) => system.from("product_mappings").select("description_key, sku, product_title").order("id").range(a, b)),
  ]);
  const mapping = new Map(mappings.map((m) => [m.description_key, m]));

  // Courier charges: per kind the best basis wins (actual > quoted > estimated); the weakest used is the shipment's basis.
  const RANK: Record<string, number> = { ACTUAL: 1, QUOTED: 2, ESTIMATED: 3 };
  const byShip = new Map<string, Map<string, { basis: string; amount: number }>>();
  for (const c of charges) {
    const kinds = byShip.get(c.shipment_id) ?? new Map();
    byShip.set(c.shipment_id, kinds);
    const cur = kinds.get(c.kind);
    if (!cur || RANK[c.basis]! < RANK[cur.basis]!) kinds.set(c.kind, { basis: c.basis, amount: num(c.amount) });
    else if (cur.basis === c.basis) cur.amount = r2(cur.amount + num(c.amount));
  }
  const itemsByShip = new Map<string, typeof items>();
  for (const i of items) itemsByShip.set(i.shipment_id, [...(itemsByShip.get(i.shipment_id) ?? []), i]);
  const rtoBy = new Map(rtos.map((r) => [r.shipment_id, r.reason ?? r.reason_code]));

  const shipIn: ShipmentIn[] = ships.map((s) => {
    const k = byShip.get(s.id) ?? new Map();
    const amt = (kind: string) => k.get(kind)?.amount ?? 0;
    const worst = Math.max(0, ...[...k.values()].map((x) => RANK[x.basis]!));
    const basis: Basis = worst === 1 ? "ACTUAL" : worst === 2 ? "QUOTED" : worst === 3 ? "ESTIMATED" : "NONE";
    const payer = courier(s.aggregator_courier_id ?? s.courier_id);
    const value = s.declared_value !== null ? num(s.declared_value) : s.cod_amount !== null ? num(s.cod_amount) : 0;
    const lines = itemsByShip.get(s.id) ?? [];
    const qty = lines.reduce((n, l) => n + l.qty, 0) || 1;
    const itemLines: ItemLine[] = lines.map((l) => {
      const m = mapping.get(normalise(l.name ?? l.sku));
      const title = m?.product_title ?? l.name ?? l.sku;
      const sku = m?.sku ?? null;
      // Phone orders carry one value for the parcel: shared equally across its units.
      return { key: m ? productKey(sku, title) : `d:${normalise(l.name ?? l.sku)}`, sku, title, qty: l.qty, unitPrice: r2(value / qty), fulfilledQty: l.qty, unmapped: !m };
    });
    return {
      id: s.id,
      awb: s.awb,
      orderRef: s.order_no,
      carrier: carriedBy(s.carrier_name, courier(s.courier_id)?.name ?? null) ?? "No courier",
      courierId: s.courier_id,
      day: istDay(s.shipment_date ?? s.created_at),
      status: s.current_status,
      weightKg: num(s.weight_kg),
      paymentType: s.payment_type === "COD" ? "COD" : "PREPAID",
      declaredValue: s.declared_value !== null ? num(s.declared_value) : null,
      codAmount: s.cod_amount !== null ? num(s.cod_amount) : null,
      consignee: { name: s.ship_to_name, phone: s.ship_to_phone, line: [s.ship_to_address1, s.ship_to_address2].filter(Boolean).join(", ") || null, city: s.ship_to_city, state: s.ship_to_state, pin: s.ship_to_postal_code },
      items: itemLines,
      rtoReason: rtoBy.get(s.id) ?? null,
      charges: {
        freight: amt("FREIGHT"),
        cod: amt("COD"),
        rto: amt("RTO"),
        reverse: amt("REVERSE"),
        weightDiscrepancy: amt("WEIGHT_DISCREPANCY"),
        fuel: amt("FUEL"),
        other: amt("OTHER"),
        gst: amt("GST"),
        basis,
        includeGst: amt("GST") === 0 && (basis === "QUOTED" || basis === "ESTIMATED") && GST_INCLUSIVE_RATES.has(payer?.adapter_key ?? ""),
      },
    };
  });

  let web: WebOrderIn[] = [];
  let links: LinkIn[] = [];
  let drop = new Set<string>();
  if (!opts.demo) {
    const orders = await all((a, b) =>
      system
        .from("shopify_orders")
        .select("id, name, ordered_at, cancelled_at, is_test, financial_status, fulfillment_status, payment_type, gross_sales, discounts_ordered, shipping_ordered, discount, shipping_charged, tax_total, total, original_total, customer_name, phone, address1, address2, city, state, postal_code, fulfillment_tracking")
        .order("id")
        .range(a, b),
    );
    const oids = orders.map((o) => o.id);
    const [oitems, refunds] = await Promise.all([
      inChunks(oids, (c) => system.from("shopify_order_items").select("order_id, sku, product_title, variant_title, quantity, unit_price, fulfilled_qty").in("order_id", c)),
      inChunks(oids, (c) => system.from("shopify_refunds").select("id, order_id, refunded_at, amount, note, shopify_refund_items(sku, product_title, quantity, amount)").in("order_id", c)),
    ]);
    const itemsBy = new Map<string, ItemLine[]>();
    for (const i of oitems) {
      const title = i.variant_title ? `${i.product_title} (${i.variant_title})` : i.product_title;
      itemsBy.set(i.order_id, [...(itemsBy.get(i.order_id) ?? []), { key: productKey(i.sku, title), sku: i.sku, title, qty: i.quantity, unitPrice: num(i.unit_price), fulfilledQty: i.fulfilled_qty }]);
    }
    const refundsBy = new Map<string, WebOrderIn["refunds"]>();
    for (const r of refunds) {
      if (num(r.amount) === 0 && !r.shopify_refund_items?.length) continue; // Shopify's ₹0 records for voided COD orders
      refundsBy.set(r.order_id, [
        ...(refundsBy.get(r.order_id) ?? []),
        { day: istDay(r.refunded_at), amount: num(r.amount), note: r.note, items: (r.shopify_refund_items ?? []).map((i) => ({ key: productKey(i.sku, i.product_title ?? "—"), sku: i.sku, title: i.product_title ?? "—", qty: i.quantity, amount: num(i.amount) })) },
      ]);
    }
    web = orders
      .filter((o) => !o.is_test)
      .map((o) => ({
        id: o.id,
        name: o.name,
        day: istDay(o.ordered_at),
        cancelled: Boolean(o.cancelled_at),
        financialStatus: o.financial_status,
        fulfillmentStatus: o.fulfillment_status,
        paymentType: o.payment_type === "COD" ? "COD" : "PREPAID",
        // As ordered. Orders saved by an older sync lack these: gross from the line items (Shopify's
        // original unit price × quantity), discounts / shipping from Shopify's order fields.
        gross: o.gross_sales !== null ? num(o.gross_sales) : r2((itemsBy.get(o.id) ?? []).reduce((n, i) => n + i.qty * i.unitPrice, 0)),
        discounts: num(o.discounts_ordered ?? o.discount),
        shipping: num(o.shipping_ordered ?? o.shipping_charged),
        taxes: num(o.tax_total),
        total: num(o.original_total ?? o.total),
        chargedAtOrder: num(o.original_total ?? o.total),
        address: { name: o.customer_name, phone: o.phone, line: [o.address1, o.address2].filter(Boolean).join(", ") || null, city: o.city, state: o.state, pin: o.postal_code },
        items: itemsBy.get(o.id) ?? [],
        refunds: refundsBy.get(o.id) ?? [],
        fulfillmentCarriers: [...new Set(((o.fulfillment_tracking ?? []) as { company: string | null }[]).map((t) => t.company ?? "—"))],
      }));
    const m = await loadMatchInputs(system);
    links = m.links.filter((l): l is Link & { orderId: string; status: "CONFIRMED" | "PROBABLE" } => l.status !== "REJECTED" && l.orderId !== null).map((l) => ({ shipmentId: l.shipmentId, orderId: l.orderId, status: l.status }));
    // The same AWB from two sources counts once.
    drop = new Set(findDuplicates(m.ships, m.links, m.orders).filter((d) => d.kind === "SAME_AWB").flatMap((d) => d.shipmentIds.filter((id) => id !== d.keep)));
  }
  const units = buildOrders(web, shipIn, links, settings, drop);
  const dataStart = units.map((u) => u.day).sort()[0] ?? null;
  return { units, settings, dataStart };
}

/** Rebuild the analytics fact views (after uploads); pg_cron also does it every 30 minutes. */
export async function refreshAnalytics(system: Db): Promise<void> {
  await system.rpc("refresh_analytics");
}
