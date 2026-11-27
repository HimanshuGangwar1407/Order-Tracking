import "server-only";
import { supabaseServer } from "@/lib/supabase/server";
import { isNormalizedStatus, type NormalizedStatus } from "@/lib/couriers/types";

/**
 * Read queries for shipments. All use the user's session client, so RLS decides visibility.
 */

export const PAGE_SIZE = 25;

export interface ShipmentFilters {
  q?: string;
  /** One or more statuses (URL: `status=A` or `status=A,B`). */
  statuses: NormalizedStatus[];
  courierId?: string;
  delayedOnly?: boolean;
  page: number;
}

export function parseShipmentFilters(params: Record<string, string | string[] | undefined>): ShipmentFilters {
  const one = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined);
  const page = Math.max(1, Number.parseInt(one("page") ?? "1", 10) || 1);
  const courier = one("courier");
  return {
    q: one("q")?.trim() || undefined,
    statuses: (one("status") ?? "").split(",").filter(isNormalizedStatus),
    courierId: courier && /^[0-9a-f-]{36}$/i.test(courier) ? courier : undefined,
    delayedOnly: one("delayed") === "1",
    page,
  };
}

/**
 * Make free text safe for a PostgREST `or=(...)` filter: drop characters that carry syntax
 * meaning there (commas, parentheses, quotes, backslash) and LIKE wildcards.
 */
export function sanitizeSearch(q: string): string {
  return q.replace(/[,()"'\\%*:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

const LIST_COLUMNS =
  "id, order_no, invoice_no, awb, ship_to_name, ship_to_city, ship_to_country, payment_type, current_status, current_status_at, last_location, dispatched_at, edd, delivered_at, is_delayed, courier:couriers(id, name)";

export async function listShipments(filters: ShipmentFilters) {
  const supabase = await supabaseServer();
  let query = supabase.from("shipments").select(LIST_COLUMNS, { count: "exact" });

  if (filters.q) {
    const term = sanitizeSearch(filters.q);
    if (term) {
      const like = `%${term}%`;
      query = query.or(
        ["awb", "order_no", "invoice_no", "ship_to_name", "ship_to_phone", "ship_to_email"]
          .map((col) => `${col}.ilike.${like}`)
          .join(","),
      );
    }
  }
  if (filters.statuses.length) query = query.in("current_status", filters.statuses);
  if (filters.courierId) query = query.eq("courier_id", filters.courierId);
  if (filters.delayedOnly) query = query.eq("is_delayed", true);

  const from = (filters.page - 1) * PAGE_SIZE;
  const { data, count, error } = await query
    .order("dispatched_at", { ascending: false, nullsFirst: true })
    .range(from, from + PAGE_SIZE - 1);
  if (error) throw new Error(`Loading shipments failed: ${error.message}`);
  return { rows: data ?? [], total: count ?? 0 };
}

export type ShipmentListRow = Awaited<ReturnType<typeof listShipments>>["rows"][number];

export async function getShipment(id: string) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from("shipments")
    .select(
      "*, courier:couriers(id, name, code, adapter_key), customer:customers(id, name, company, phone, email), items:shipment_items(id, sku, name, batch_no, qty), events:tracking_events(id, status, raw_status, raw_code, description, location, lat, lng, occurred_at, source)",
    )
    .eq("id", id)
    .order("occurred_at", { referencedTable: "tracking_events", ascending: false })
    .maybeSingle();
  if (error) throw new Error(`Loading shipment failed: ${error.message}`);
  return data;
}

export type ShipmentDetail = NonNullable<Awaited<ReturnType<typeof getShipment>>>;

export async function findShipmentByReference(reference: string) {
  const supabase = await supabaseServer();
  const term = reference.trim();
  const { data, error } = await supabase
    .from("shipments")
    .select("id")
    .or(`awb.eq.${sanitizeSearch(term)},order_no.eq.${sanitizeSearch(term)},invoice_no.eq.${sanitizeSearch(term)}`)
    .limit(2);
  if (error) throw new Error(`Lookup failed: ${error.message}`);
  return data ?? [];
}

export async function listCourierOptions() {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("couriers").select("id, name").order("name");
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
