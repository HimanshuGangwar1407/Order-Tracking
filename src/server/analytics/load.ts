import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { can, type Role } from "@/lib/permissions";
import { carriedBy, carrierBrand, carrierNamePattern, sameCarrier } from "@/lib/couriers/carrier";
import type { ExternalSale, ItemFact, OtherCost, ShipmentFact } from "./metrics";

type Db = SupabaseClient<Database>;

export interface AnalyticsFilters {
  from: string; // yyyy-mm-dd
  to: string;
  courierId?: string | null;
  /** Carried by (brand): parcels booked through an aggregator count for the carrier. */
  carrier?: string | null;
  category?: string | null;
  sku?: string | null;
  state?: string | null;
  customer?: string | null;
  payment?: "PREPAID" | "COD" | null;
  demo?: boolean;
}

export interface AnalyticsData {
  facts: ShipmentFact[];
  items: ItemFact[];
  external: ExternalSale[];
  otherCosts: OtherCost[];
}

/** Costs, shipping spend and profit: Admin and Management, Sales only when Settings allows it. */
export function canSeeCosts(role: Role, salesCanSeeCosts: boolean): boolean {
  return can(role, "analytics.costs") || (role === "sales" && salesCanSeeCosts);
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * Fact rows for a period and filters, from the analytics materialised views (service role: they
 * have no RLS; the caller has checked the user may see analytics). Product / category filters
 * keep shipments that contain that product.
 */
export async function loadAnalytics(system: Db, f: AnalyticsFilters): Promise<AnalyticsData> {
  const couriers = f.courierId || f.carrier ? ((await system.from("couriers").select("id, name")).data ?? []) : [];
  const nameOf = (id: string | null) => (id ? (couriers.find((c) => c.id === id)?.name ?? null) : null);
  // A courier: tracked with it, paid to it, or carried by it (Delhivery parcels booked through Shipway).
  const courierOr = (() => {
    if (!f.courierId) return null;
    const ors = [`courier_id.eq.${f.courierId}`, `payer_id.eq.${f.courierId}`];
    const name = nameOf(f.courierId);
    const like = name ? carrierNamePattern(carrierBrand(name) ?? name) : null;
    if (like) ors.push(`carrier_name.ilike.${like}`);
    return ors.join(",");
  })();
  let facts: ShipmentFact[] = [];
  for (let from = 0; from < 200_000; from += 1000) {
    let q = system.from("analytics_shipment_facts").select("*").gte("day", f.from).lte("day", f.to).eq("is_demo", Boolean(f.demo));
    if (courierOr) q = q.or(courierOr);
    if (f.state) q = q.eq("state", f.state);
    if (f.customer) q = q.eq("customer", f.customer);
    if (f.payment) q = q.eq("payment_type", f.payment);
    const { data, error } = await q.order("shipment_id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) facts.push(toFact(r as Record<string, unknown>));
    if (!data || data.length < 1000) break;
  }
  if (f.carrier) facts = facts.filter((x) => sameCarrier(carriedBy(x.carrierName, nameOf(x.courierId)), f.carrier));

  const ids = facts.map((x) => x.shipmentId);
  const items: ItemFact[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await system.from("analytics_item_facts").select("*").in("shipment_id", ids.slice(i, i + 300));
    if (error) throw new Error(error.message);
    for (const r of data ?? []) items.push({ shipmentId: r.shipment_id!, sku: r.sku!, name: r.name ?? r.sku!, category: r.category ?? "Uncategorised", qty: num(r.qty), lineValue: num(r.line_value), lineCost: numOrNull(r.line_cost), costKnown: Boolean(r.cost_known) });
  }

  let keep: Set<string> | null = null;
  if (f.sku || f.category) {
    keep = new Set(items.filter((i) => (!f.sku || i.sku === f.sku) && (!f.category || i.category === f.category)).map((i) => i.shipmentId));
  }

  let external: ExternalSale[] = [];
  if (!f.demo && !f.courierId && !f.carrier) {
    let q = system.from("external_sales").select("*").gte("sale_date", f.from).lte("sale_date", f.to).limit(50_000);
    if (f.state) q = q.eq("state", f.state);
    if (f.customer) q = q.eq("customer", f.customer);
    if (f.payment) q = q.eq("payment_type", f.payment);
    if (f.sku) q = q.eq("sku", f.sku);
    if (f.category) q = q.eq("category", f.category);
    const { data } = await q;
    const { data: app } = await system.from("app_settings").select("default_gst_percent").maybeSingle();
    external = (data ?? []).map((e) => ({
      orderNo: e.order_no,
      day: e.sale_date,
      customer: e.customer,
      state: e.state,
      city: e.city,
      paymentType: (e.payment_type as "PREPAID" | "COD" | null) ?? null,
      sku: e.sku,
      product: e.product,
      category: e.category,
      qty: e.qty,
      value: Number(e.value),
      valuesIncludeGst: e.values_include_gst,
      gstPercent: Number(e.gst_percent ?? app?.default_gst_percent ?? 18),
      cost: numOrNull(e.cost),
    }));
  }

  const { data: oc } = await system.from("other_costs").select("month, category, amount").gte("month", `${f.from.slice(0, 7)}-01`).lte("month", f.to);
  return {
    facts: keep ? facts.filter((x) => keep!.has(x.shipmentId)) : facts,
    items: keep ? items.filter((i) => keep!.has(i.shipmentId) && (!f.sku || i.sku === f.sku) && (!f.category || i.category === f.category)) : items,
    external,
    // Overheads belong to the business, not to a courier / product / region slice.
    otherCosts: f.courierId || f.carrier || f.sku || f.category || f.state || f.customer || f.payment ? [] : (oc ?? []).map((c) => ({ month: c.month, category: c.category, amount: Number(c.amount) })),
  };
}

function toFact(r: Record<string, unknown>): ShipmentFact {
  return {
    shipmentId: String(r.shipment_id),
    day: String(r.day),
    month: String(r.month),
    courierId: (r.courier_id as string | null) ?? null,
    payerId: (r.payer_id as string | null) ?? null,
    carrierName: (r.carrier_name as string | null) ?? null,
    state: (r.state as string | null) ?? null,
    city: (r.city as string | null) ?? null,
    postalCode: (r.postal_code as string | null) ?? null,
    customer: (r.customer as string | null) ?? null,
    paymentType: r.payment_type === "COD" ? "COD" : "PREPAID",
    status: String(r.status),
    orderValue: num(r.order_value),
    valuesIncludeGst: Boolean(r.values_include_gst),
    gstPercent: num(r.gst_percent),
    weightKg: num(r.weight_kg),
    units: num(r.units),
    productCost: num(r.product_cost),
    productCostKnown: Boolean(r.product_cost_known),
    freight: num(r.freight),
    codCharge: num(r.cod_charge),
    fuel: num(r.fuel),
    gstOnCharges: num(r.gst_on_charges),
    weightDiscrepancy: num(r.weight_discrepancy),
    rtoCharge: num(r.rto_charge),
    reverseCharge: num(r.reverse_charge),
    otherCharge: num(r.other_charge),
    costBasis: (r.cost_basis as ShipmentFact["costBasis"]) ?? "NONE",
    bookingPrice: numOrNull(r.booking_price),
    bookingCheapestPrice: numOrNull(r.booking_cheapest_price),
    rtoReason: (r.rto_reason as string | null) ?? null,
    codStatus: (r.cod_status as string | null) ?? null,
    codAmount: numOrNull(r.cod_amount),
    collectedAt: (r.collected_at as string | null) ?? null,
    remittedAt: (r.remitted_at as string | null) ?? null,
    remittedAmount: numOrNull(r.remitted_amount),
  };
}

/** Rebuild the fact tables now (after uploads); pg_cron also does it every 30 minutes. */
export async function refreshAnalytics(system: Db): Promise<void> {
  await system.rpc("refresh_analytics");
}
