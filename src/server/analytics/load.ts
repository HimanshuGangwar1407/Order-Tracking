import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { can, type Role } from "@/lib/permissions";
import { carriedBy, carrierBrand, carrierNamePattern } from "@/lib/couriers/carrier";
import { computeOrder, DEFAULT_CHARGE_SETTINGS, type Basis, type Bucket, type ChargeSettings, type OrderFact, type OrderRow } from "./delivery";

type Db = SupabaseClient<Database>;

export interface AnalyticsFilters {
  from: string; // yyyy-mm-dd
  to: string;
  courierId?: string | null;
  state?: string | null;
  payment?: "PREPAID" | "COD" | null;
  demo?: boolean;
}

/** Delivery and selling charges: Admin and Management, Sales only when Settings allows it. */
export function canSeeCosts(role: Role, salesCanSeeCosts: boolean): boolean {
  return can(role, "analytics.costs") || (role === "sales" && salesCanSeeCosts);
}

/** Gateway / Shopify fees, GST on charges and the delivery-cost alert limit (Settings → Analytics). */
export async function loadChargeSettings(system: Db): Promise<ChargeSettings> {
  const { data } = await system.from("app_settings").select("gateway_fee_percent, gateway_fixed_fee, shopify_fee_percent, charges_gst_percent, delivery_cost_alert_percent").maybeSingle();
  if (!data) return DEFAULT_CHARGE_SETTINGS;
  return {
    gatewayFeePercent: Number(data.gateway_fee_percent),
    gatewayFixedFee: Number(data.gateway_fixed_fee),
    shopifyFeePercent: Number(data.shopify_fee_percent),
    gstPercent: Number(data.charges_gst_percent),
    alertPercent: Number(data.delivery_cost_alert_percent),
  };
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Couriers whose rate APIs return prices that include GST (Delhivery: "incl. GST"; Ekart: total incl. tax). */
const GST_INCLUSIVE_RATES = new Set(["delhivery", "ekart"]);

/**
 * One fact per shipment in the period (filters applied), from the analytics fact view (service role:
 * it has no RLS; the caller has checked the user may see analytics), with the selling side from the
 * linked Shopify order when there is one.
 */
export async function loadDeliveryFacts(system: Db, f: AnalyticsFilters): Promise<OrderFact[]> {
  const { data: couriers } = await system.from("couriers").select("id, name, adapter_key");
  const courier = (id: string | null) => (id ? (couriers ?? []).find((c) => c.id === id) : undefined);
  // A courier: tracked with it, paid to it, or carried by it (Delhivery parcels booked through Shipway).
  const courierOr = (() => {
    if (!f.courierId) return null;
    const ors = [`courier_id.eq.${f.courierId}`, `payer_id.eq.${f.courierId}`];
    const name = courier(f.courierId)?.name;
    const like = name ? carrierNamePattern(carrierBrand(name) ?? name) : null;
    if (like) ors.push(`carrier_name.ilike.${like}`);
    return ors.join(",");
  })();

  const facts: Record<string, unknown>[] = [];
  for (let from = 0; from < 200_000; from += 1000) {
    let q = system.from("analytics_shipment_facts").select("*").gte("day", f.from).lte("day", f.to).eq("is_demo", Boolean(f.demo)).neq("status", "CANCELLED");
    if (courierOr) q = q.or(courierOr);
    if (f.state) q = q.eq("state", f.state);
    if (f.payment) q = q.eq("payment_type", f.payment);
    const { data, error } = await q.order("shipment_id").range(from, from + 999);
    if (error) throw new Error(error.message);
    facts.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }

  // Order numbers / AWBs and the linked Shopify orders' selling side.
  const ids = facts.map((r) => String(r.shipment_id));
  const ships = new Map<string, { order_no: string | null; awb: string | null }>();
  const shop = new Map<string, { subtotal: number | null; total: number; discount: number | null; shipping_charged: number | null; tax_total: number | null; taxes_included: boolean | null; original_total: number | null }>();
  for (let i = 0; i < ids.length; i += 300) {
    const chunk = ids.slice(i, i + 300);
    const [s, o] = await Promise.all([
      system.from("shipments").select("id, order_no, awb").in("id", chunk),
      system.from("shopify_orders").select("shipment_id, subtotal, total, discount, shipping_charged, tax_total, taxes_included, original_total").in("shipment_id", chunk),
    ]);
    if (s.error) throw new Error(s.error.message);
    if (o.error) throw new Error(o.error.message);
    for (const x of s.data ?? []) ships.set(x.id, { order_no: x.order_no, awb: x.awb });
    for (const x of o.data ?? []) if (x.shipment_id) shop.set(x.shipment_id, x);
  }

  return facts.map((r) => {
    const id = String(r.shipment_id);
    const payer = courier((r.payer_id as string | null) ?? null);
    const tracked = courier((r.courier_id as string | null) ?? null);
    const gstPct = num(r.gst_percent) || 18;
    const so = shop.get(id);
    let selling: OrderFact["selling"];
    if (so) {
      const total = num(so.total);
      const shipping = num(so.shipping_charged);
      // Before the sync filled tax_total: GST worked out from the default rate (prices include GST in India).
      const gst = so.tax_total !== null ? num(so.tax_total) : r2((total * gstPct) / (100 + gstPct));
      selling = { source: "shopify", sellingPrice: so.subtotal !== null ? num(so.subtotal) : r2(total - shipping), discount: num(so.discount), shippingCharged: shipping, gstCollected: gst, finalOrderValue: total, chargedAtOrder: so.original_total !== null ? num(so.original_total) : total };
    } else {
      // No Shopify order: the shipment's order value (with or without GST, as recorded) and the
      // shipping fee the customer paid (Shipway imports).
      const value = num(r.order_value);
      const incl = Boolean(r.values_include_gst);
      const gst = incl ? r2((value * gstPct) / (100 + gstPct)) : r2((value * gstPct) / 100);
      const final = incl ? value : r2(value + gst);
      const shipping = num(r.customer_shipping_fee);
      selling = { source: "shipment", sellingPrice: r2(Math.max(0, final - shipping)), discount: 0, shippingCharged: shipping, gstCollected: gst, finalOrderValue: final, chargedAtOrder: final };
    }
    const basis = ((r.cost_basis as string) ?? "NONE") as Basis;
    const explicitGst = num(r.gst_on_charges);
    return {
      shipmentId: id,
      orderNo: ships.get(id)?.order_no ?? null,
      awb: ships.get(id)?.awb ?? null,
      day: String(r.day),
      customer: (r.customer as string | null) ?? null,
      state: (r.state as string | null) ?? null,
      postalCode: (r.postal_code as string | null) ?? null,
      carrier: carriedBy((r.carrier_name as string | null) ?? null, tracked?.name ?? null) ?? "No courier",
      paymentType: r.payment_type === "COD" ? "COD" : "PREPAID",
      status: String(r.status),
      weightKg: num(r.weight_kg),
      selling,
      charges: {
        freight: num(r.freight),
        cod: num(r.cod_charge),
        rto: num(r.rto_charge),
        reverse: num(r.reverse_charge),
        weightDiscrepancy: num(r.weight_discrepancy),
        fuel: num(r.fuel),
        other: num(r.other_charge),
        gst: explicitGst,
        basis,
        // Quoted / estimated rates from Delhivery or Ekart already include GST. Actual charges
        // (charges reports) are taken as before GST unless the report has a GST column.
        includeGst: explicitGst === 0 && basis !== "ACTUAL" && basis !== "NONE" && GST_INCLUSIVE_RATES.has(payer?.adapter_key ?? ""),
      },
    };
  });
}

/** Orders with every charge worked out, after all filters (page and exports use the same rows). */
export async function loadOrderRows(system: Db, f: AnalyticsFilters, status: Bucket | null): Promise<{ rows: OrderRow[]; settings: ChargeSettings }> {
  const [facts, settings] = await Promise.all([loadDeliveryFacts(system, f), loadChargeSettings(system)]);
  const rows = facts.map((x) => computeOrder(x, settings)).filter((r): r is OrderRow => r !== null && (!status || r.bucket === status));
  rows.sort((a, b) => b.day.localeCompare(a.day) || String(b.orderNo).localeCompare(String(a.orderNo)));
  return { rows, settings };
}

/** Rebuild the fact tables now (after uploads); pg_cron also does it every 30 minutes. */
export async function refreshAnalytics(system: Db): Promise<void> {
  await system.rpc("refresh_analytics");
}
