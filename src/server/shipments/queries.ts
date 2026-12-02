import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { supabaseServer } from "@/lib/supabase/server";
import { isNormalizedStatus, type NormalizedStatus } from "@/lib/couriers/types";
import { carrierBrand, carrierNamePattern, sameCarrier } from "@/lib/couriers/carrier";

/**
 * Read queries for shipments. All use the user's session client, so RLS decides visibility.
 */
type Db = SupabaseClient<Database>;

export const PAGE_SIZE = 25;
export const PAGE_SIZES = [25, 50, 100] as const;

export const SORTS = {
  created: "shipment_date", // order date, else created in the app
  dispatched: "dispatched_at",
  edd: "edd",
  updated: "current_status_at",
  order: "order_no",
  awb: "awb",
  city: "ship_to_city",
  value: "declared_value",
} as const;
export type SortKey = keyof typeof SORTS;

export interface ShipmentFilters {
  q?: string;
  /** One or more statuses (URL: `status=A` or `status=A,B`). */
  statuses: NormalizedStatus[];
  courierId?: string;
  /** Carried by (brand, e.g. "Delhivery"): includes parcels booked through an aggregator. */
  carrier?: string;
  delayedOnly?: boolean;
  /** yyyy-mm-dd, on the date the shipment was created (booked). */
  from?: string;
  to?: string;
  state?: string;
  country?: string;
  payment?: "PREPAID" | "COD";
  demo?: "only" | "hide";
  sort: SortKey;
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseShipmentFilters(params: Record<string, string | string[] | undefined>): ShipmentFilters {
  const one = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined);
  const page = Math.max(1, Number.parseInt(one("page") ?? "1", 10) || 1);
  const size = Number(one("size"));
  const courier = one("courier");
  const carrier = one("carrier")?.replace(/[^A-Za-z0-9 ]/g, "").trim().slice(0, 40);
  const sort = one("sort");
  const payment = one("payment");
  const country = one("country")?.toUpperCase();
  return {
    q: one("q")?.trim() || undefined,
    statuses: (one("status") ?? "").split(",").filter(isNormalizedStatus),
    courierId: courier && /^[0-9a-f-]{36}$/i.test(courier) ? courier : undefined,
    carrier: carrier || undefined,
    delayedOnly: one("delayed") === "1",
    from: DATE.test(one("from") ?? "") ? one("from") : undefined,
    to: DATE.test(one("to") ?? "") ? one("to") : undefined,
    state: one("state")?.trim().slice(0, 60) || undefined,
    country: country && /^[A-Z]{2}$/.test(country) ? country : undefined,
    payment: payment === "PREPAID" || payment === "COD" ? payment : undefined,
    demo: one("demo") === "only" || one("demo") === "hide" ? (one("demo") as "only" | "hide") : undefined,
    sort: sort && sort in SORTS ? (sort as SortKey) : "created",
    dir: one("dir") === "asc" ? "asc" : "desc",
    page,
    pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : PAGE_SIZE,
  };
}

/** The filters as URL params (for links that keep the current filters). */
export function filtersToParams(f: ShipmentFilters, overrides: Record<string, string | null> = {}): URLSearchParams {
  const p = new URLSearchParams();
  const set = (k: string, v: string | undefined | null) => v && p.set(k, v);
  set("q", f.q);
  if (f.statuses.length) p.set("status", f.statuses.join(","));
  set("courier", f.courierId);
  set("carrier", f.carrier);
  if (f.delayedOnly) p.set("delayed", "1");
  set("from", f.from);
  set("to", f.to);
  set("state", f.state);
  set("country", f.country);
  set("payment", f.payment);
  set("demo", f.demo);
  if (f.sort !== "created") p.set("sort", f.sort);
  if (f.dir !== "desc") p.set("dir", f.dir);
  if (f.pageSize !== PAGE_SIZE) p.set("size", String(f.pageSize));
  if (f.page > 1) p.set("page", String(f.page));
  for (const [k, v] of Object.entries(overrides)) {
    if (v === null) p.delete(k);
    else p.set(k, v);
  }
  return p;
}

export function hasActiveFilters(f: ShipmentFilters): boolean {
  return Boolean(f.q || f.statuses.length || f.courierId || f.carrier || f.delayedOnly || f.from || f.to || f.state || f.country || f.payment || f.demo);
}

/**
 * Make free text safe for a PostgREST `or=(...)` filter: drop characters that carry syntax
 * meaning there (commas, parentheses, quotes, backslash) and LIKE wildcards.
 */
export function sanitizeSearch(q: string): string {
  return q.replace(/[,()"'\\%*:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

export const LIST_COLUMNS =
  "id, order_no, invoice_no, awb, ship_to_name, ship_to_phone, ship_to_city, ship_to_state, ship_to_country, payment_type, cod_amount, declared_value, currency, current_status, current_status_at, last_location, created_at, shipment_date, dispatched_at, edd, delivered_at, is_delayed, is_demo, attempt_count, weight_kg, carrier_name, courier:couriers(id, name, code, adapter_key)";

/** Shipment IDs whose items match a SKU, product name or batch number. */
async function idsByItem(db: Db, term: string): Promise<string[]> {
  const like = `%${term}%`;
  const { data } = await db.from("shipment_items").select("shipment_id").or(`sku.ilike.${like},name.ilike.${like},batch_no.ilike.${like}`).limit(1000);
  return [...new Set((data ?? []).map((r) => r.shipment_id))];
}

/** Apply the filters to a shipments query (shared by the list, exports and bulk actions). */
/** The filter methods used below (the real builder type depends on the select string). */
interface Filterable {
  or(filters: string): Filterable;
  in(column: string, values: string[]): Filterable;
  eq(column: string, value: unknown): Filterable;
  gte(column: string, value: string): Filterable;
  lt(column: string, value: string): Filterable;
  ilike(column: string, pattern: string): Filterable;
}

/** What applyFilters needs from the database, looked up first (the builder is synchronous). */
export interface FilterContext {
  /** Shipments whose products match the search. */
  itemIds: string[];
  /** Name of the selected courier (its carried parcels match too). */
  courierName?: string | null;
  /** Couriers that are the selected carrier (their shipments without a carrier name match). */
  carrierCourierIds: string[];
}

export async function filterContext(db: Db, f: ShipmentFilters): Promise<FilterContext> {
  const term = f.q ? sanitizeSearch(f.q) : "";
  const needCouriers = Boolean(f.courierId || f.carrier);
  const [itemIds, couriers] = await Promise.all([term ? idsByItem(db, term) : Promise.resolve([]), needCouriers ? db.from("couriers").select("id, name").then((r) => r.data ?? []) : Promise.resolve([])]);
  return {
    itemIds,
    courierName: f.courierId ? (couriers.find((c) => c.id === f.courierId)?.name ?? null) : null,
    carrierCourierIds: f.carrier ? couriers.filter((c) => sameCarrier(c.name, f.carrier)).map((c) => c.id) : [],
  };
}

/**
 * Apply the filters to a shipments query (shared by the list, exports and bulk actions).
 * Synchronous on purpose: the query builder is "thenable", so returning it from an async
 * function would run it.
 */
export function applyFilters<Q>(query: Q, f: ShipmentFilters, ctx: FilterContext): Q {
  const ids = ctx.itemIds;
  let q = query as unknown as Filterable;
  if (f.q) {
    const term = sanitizeSearch(f.q);
    if (term) {
      const like = `%${term}%`;
      const ors = ["awb", "order_no", "invoice_no", "ship_to_name", "ship_to_phone", "ship_to_email", "ship_to_city"].map((col) => `${col}.ilike.${like}`);
      if (ids.length) ors.push(`id.in.(${ids.slice(0, 500).join(",")})`);
      q = q.or(ors.join(","));
    }
  }
  if (f.statuses.length) q = q.in("current_status", f.statuses);
  // The courier it is tracked with, the aggregator it was booked through, or the carrier named on
  // it (a Delhivery parcel booked through Shipway counts for both Delhivery and Shipway).
  if (f.courierId) {
    const ors = [`courier_id.eq.${f.courierId}`, `aggregator_courier_id.eq.${f.courierId}`];
    const like = ctx.courierName ? carrierNamePattern(carrierBrand(ctx.courierName) ?? ctx.courierName) : null;
    if (like) ors.push(`carrier_name.ilike.${like}`);
    q = q.or(ors.join(","));
  }
  // Carried by: the carrier named on it, or (no carrier name) the courier it is tracked with.
  if (f.carrier) {
    const like = carrierNamePattern(f.carrier);
    const ors = like ? [`carrier_name.ilike.${like}`] : [];
    if (ctx.carrierCourierIds.length) ors.push(`and(carrier_name.is.null,courier_id.in.(${ctx.carrierCourierIds.join(",")}))`);
    q = ors.length ? q.or(ors.join(",")) : q.eq("id", "00000000-0000-0000-0000-000000000000");
  }
  if (f.delayedOnly) q = q.eq("is_delayed", true);
  if (f.from) q = q.gte("shipment_date", `${f.from}T00:00:00+05:30`);
  if (f.to) q = q.lt("shipment_date", nextDay(f.to));
  if (f.state) q = q.ilike("ship_to_state", sanitizeSearch(f.state));
  if (f.country) q = q.eq("ship_to_country", f.country);
  if (f.payment) q = q.eq("payment_type", f.payment);
  if (f.demo === "only") q = q.eq("is_demo", true);
  if (f.demo === "hide") q = q.eq("is_demo", false);
  return q as unknown as Q;
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00+05:30`);
  return new Date(d.getTime() + 86_400_000).toISOString();
}

export async function listShipments(filters: ShipmentFilters) {
  const db = await supabaseServer();
  const ctx = await filterContext(db, filters);
  const query = applyFilters(db.from("shipments").select(LIST_COLUMNS, { count: "exact" }), filters, ctx);
  const from = (filters.page - 1) * filters.pageSize;
  const { data, count, error } = await query
    .order(SORTS[filters.sort], { ascending: filters.dir === "asc", nullsFirst: false })
    .order("id")
    .range(from, from + filters.pageSize - 1);
  if (error) throw new Error(`Loading shipments failed: ${error.message}`);
  return { rows: data ?? [], total: count ?? 0 };
}

export type ShipmentListRow = Awaited<ReturnType<typeof listShipments>>["rows"][number];

/** All shipments matching the filters (for exports), capped. */
export async function listAllShipments(filters: ShipmentFilters, cap = 5000) {
  const db = await supabaseServer();
  const rows: ShipmentListRow[] = [];
  const ctx = await filterContext(db, filters);
  for (let from = 0; from < cap; from += 1000) {
    const query = applyFilters(db.from("shipments").select(`${LIST_COLUMNS}, items:shipment_items(sku, name, batch_no, qty)`), filters, ctx);
    const { data, error } = await query.order(SORTS[filters.sort], { ascending: filters.dir === "asc", nullsFirst: false }).order("id").range(from, Math.min(cap, from + 1000) - 1);
    if (error) throw new Error(`Loading shipments failed: ${error.message}`);
    rows.push(...((data ?? []) as unknown as ShipmentListRow[]));
    if (!data || data.length < 1000) break;
  }
  return rows as (ShipmentListRow & { items?: { sku: string; name: string; batch_no: string | null; qty: number }[] })[];
}

export async function listShipmentsByIds(ids: string[]) {
  const db = await supabaseServer();
  const { data, error } = await db.from("shipments").select(`${LIST_COLUMNS}, items:shipment_items(sku, name, batch_no, qty)`).in("id", ids.slice(0, 1000));
  if (error) throw new Error(`Loading shipments failed: ${error.message}`);
  return (data ?? []) as unknown as (ShipmentListRow & { items?: { sku: string; name: string; batch_no: string | null; qty: number }[] })[];
}

export async function getShipment(id: string) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from("shipments")
    .select(
      "*, courier:couriers(id, name, code, adapter_key), customer:customers(id, name, company, phone, email), items:shipment_items(id, sku, name, batch_no, qty, product_id), events:tracking_events(id, status, raw_status, raw_code, description, location, lat, lng, occurred_at, source), pod:proof_of_delivery(*), cod:cod_records(*), rto:rto_records(*), notes:shipment_notes(id, body, created_at, author_id), exceptions(id, type, status, priority, title, opened_at, resolved_at)",
    )
    .eq("id", id)
    .order("occurred_at", { referencedTable: "tracking_events", ascending: false })
    .order("created_at", { referencedTable: "shipment_notes", ascending: false })
    .maybeSingle();
  if (error) throw new Error(`Loading shipment failed: ${error.message}`);
  return data;
}

export type ShipmentDetail = NonNullable<Awaited<ReturnType<typeof getShipment>>>;

export async function findShipmentByReference(reference: string) {
  const supabase = await supabaseServer();
  const term = sanitizeSearch(reference.trim());
  if (!term) return [];
  const { data, error } = await supabase.from("shipments").select("id").or(`awb.eq.${term},order_no.eq.${term},invoice_no.eq.${term}`).limit(2);
  if (error) throw new Error(`Lookup failed: ${error.message}`);
  return data ?? [];
}

/** Carriers to filter by: every courier plus every carrier named on shipments ("Amazon", "Xpressbees"…). */
export async function listCarrierOptions(): Promise<string[]> {
  const supabase = await supabaseServer();
  const [{ data: couriers }, { data: named }] = await Promise.all([
    supabase.from("couriers").select("name"),
    supabase.from("shipments").select("carrier_name").not("carrier_name", "is", null).limit(50_000),
  ]);
  const out = new Map<string, string>();
  for (const n of [...(couriers ?? []).map((c) => c.name), ...(named ?? []).map((r) => carrierBrand(r.carrier_name))]) {
    if (n) out.set(n.toLowerCase().replace(/[^a-z0-9]/g, ""), out.get(n.toLowerCase().replace(/[^a-z0-9]/g, "")) ?? n);
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

export async function listCourierOptions() {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("couriers").select("id, name, code, adapter_key").order("name");
  return data ?? [];
}

export async function getStatusSummary(since?: Date) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("shipment_status_summary", since ? { since: since.toISOString() } : {});
  if (error) throw new Error(`Loading summary failed: ${error.message}`);
  return data ?? [];
}

export async function listAttentionShipments(limit = 8) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from("shipments")
    .select(LIST_COLUMNS)
    .or("is_delayed.eq.true,current_status.in.(DELIVERY_FAILED,ON_HOLD,RTO_INITIATED,LOST,DAMAGED)")
    .not("current_status", "in", "(DELIVERED,RTO_DELIVERED,CANCELLED)")
    .order("current_status_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Loading shipments failed: ${error.message}`);
  return data ?? [];
}

/** Distinct states with shipments (for the filter dropdown). */
export async function listStates(): Promise<string[]> {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("shipments").select("ship_to_state").not("ship_to_state", "is", null).limit(5000);
  return [...new Set((data ?? []).map((r) => r.ship_to_state as string))].sort();
}

export async function listCountries(): Promise<string[]> {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("shipments").select("ship_to_country").limit(5000);
  return [...new Set((data ?? []).map((r) => r.ship_to_country))].sort();
}
