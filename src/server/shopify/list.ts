import "server-only";
import { supabaseServer } from "@/lib/supabase/server";
import { sanitizeSearch } from "@/server/shipments/queries";

/**
 * Shopify Orders list (user session: RLS lets signed-in staff only see customer data).
 */
export const SHOPIFY_PAGE_SIZE = 50;
const SHIPPED_FULFILLMENT = "(FULFILLED,PARTIALLY_FULFILLED,IN_PROGRESS)";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ShopifyOrderFilters {
  q?: string;
  status?: "unshipped" | "shipped" | "cancelled";
  payment?: "COD" | "PREPAID";
  from?: string;
  to?: string;
  page: number;
}

export function parseShopifyOrderFilters(sp: Record<string, string | string[] | undefined>): ShopifyOrderFilters {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const status = one("status");
  const payment = one("payment");
  return {
    q: one("q")?.trim().slice(0, 100) || undefined,
    // Default view: what still needs shipping.
    status: status === "all" ? undefined : status === "shipped" || status === "cancelled" ? status : "unshipped",
    payment: payment === "COD" || payment === "PREPAID" ? payment : undefined,
    from: DATE.test(one("from") ?? "") ? one("from") : undefined,
    to: DATE.test(one("to") ?? "") ? one("to") : undefined,
    page: Math.max(1, Number.parseInt(one("page") ?? "1", 10) || 1),
  };
}

export function shopifyFiltersToParams(f: ShopifyOrderFilters, overrides: Record<string, string | null> = {}): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  p.set("status", f.status ?? "all");
  if (f.payment) p.set("payment", f.payment);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.page > 1) p.set("page", String(f.page));
  for (const [k, v] of Object.entries(overrides)) {
    if (v === null) p.delete(k);
    else p.set(k, v);
  }
  return p;
}

const LIST_COLUMNS =
  "id, name, ordered_at, financial_status, fulfillment_status, payment_type, cod_amount, total, currency, cancelled_at, customer_name, phone, city, state, postal_code, total_weight_kg, shipment_id, fulfillment_pushed_at, fulfillment_error, tags, items:shopify_order_items(quantity), shipment:shipments(id, awb, current_status)";

export async function listShopifyOrders(f: ShopifyOrderFilters) {
  const db = await supabaseServer();
  let q = db.from("shopify_orders").select(LIST_COLUMNS, { count: "exact" });
  if (f.status === "cancelled") q = q.not("cancelled_at", "is", null);
  if (f.status === "shipped") q = q.is("cancelled_at", null).or(`shipment_id.not.is.null,fulfillment_status.in.${SHIPPED_FULFILLMENT}`);
  if (f.status === "unshipped") q = q.is("cancelled_at", null).is("shipment_id", null).or(`fulfillment_status.is.null,fulfillment_status.not.in.${SHIPPED_FULFILLMENT}`);
  if (f.payment) q = q.eq("payment_type", f.payment);
  if (f.from) q = q.gte("ordered_at", `${f.from}T00:00:00+05:30`);
  if (f.to) q = q.lt("ordered_at", new Date(Date.parse(`${f.to}T00:00:00+05:30`) + 86_400_000).toISOString());
  const term = f.q ? sanitizeSearch(f.q).replace(/^#/, "") : "";
  if (term) {
    const like = `%${term}%`;
    const ors = [`name.ilike.${like}`, `customer_name.ilike.${like}`, `phone.ilike.${like}`, `postal_code.ilike.${like}`, `email.ilike.${like}`];
    if (/^\d{1,9}$/.test(term)) ors.push(`order_number.eq.${term}`);
    q = q.or(ors.join(","));
  }
  const from = (f.page - 1) * SHOPIFY_PAGE_SIZE;
  const { data, count, error } = await q.order("ordered_at", { ascending: false }).range(from, from + SHOPIFY_PAGE_SIZE - 1);
  if (error) throw new Error(`Loading Shopify orders failed: ${error.message}`);
  return { rows: data ?? [], total: count ?? 0 };
}

export type ShopifyOrderListRow = Awaited<ReturnType<typeof listShopifyOrders>>["rows"][number];
