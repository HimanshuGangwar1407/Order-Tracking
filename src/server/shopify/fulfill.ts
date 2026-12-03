import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { appUrl } from "@/lib/app-url";
import { carriedBy } from "@/lib/couriers/carrier";
import type { ShopifyClient } from "@/lib/shopify/client";
import { FULFILLMENT_CREATE, FULFILLMENT_ORDERS_QUERY } from "@/lib/shopify/queries";
import { logShopify, shopifyClient } from "./sync";

type Db = SupabaseClient<Database>;

/** Fulfillment orders that can still be fulfilled (the rest are done, cancelled or on hold). */
const FULFILLABLE = new Set(["OPEN", "IN_PROGRESS"]);

/** The fulfillment input for Shopify (pure: unit-tested). */
export function fulfillmentInput(fulfillmentOrderIds: string[], t: { awb: string; company: string; url: string }) {
  return {
    lineItemsByFulfillmentOrder: fulfillmentOrderIds.map((fulfillmentOrderId) => ({ fulfillmentOrderId })),
    trackingInfo: { number: t.awb, company: t.company, url: t.url },
    // Shopify emails / texts the customer its shipping confirmation with the tracking link.
    notifyCustomer: true,
  };
}

export interface PushResult {
  ok: boolean;
  message: string;
}

/**
 * Tell Shopify the order has shipped: a fulfillment with the AWB, the carrier's name and our
 * public tracking page, which also notifies the customer. Saves the outcome on the order.
 */
export async function pushFulfillment(db: Db, orderId: string, opts: { client?: ShopifyClient } = {}): Promise<PushResult> {
  const { data: o } = await db.from("shopify_orders").select("id, shopify_id, name, shipment_id, fulfillment_pushed_at").eq("id", orderId).maybeSingle();
  if (!o) return { ok: false, message: "Shopify order not found." };
  if (!o.shipment_id) return { ok: false, message: `${o.name} isn't linked to a shipment yet.` };
  const { data: s } = await db.from("shipments").select("awb, carrier_name, public_token, courier:couriers(name)").eq("id", o.shipment_id).maybeSingle();
  if (!s?.awb) return { ok: false, message: `${o.name}: the shipment has no AWB yet.` };
  const company = carriedBy(s.carrier_name, s.courier?.name) ?? "Courier";
  const url = `${appUrl()}/track/${s.public_token}`;

  const save = async (ok: boolean, message: string) => {
    await db.from("shopify_orders").update(ok ? { fulfillment_pushed_at: new Date().toISOString(), fulfillment_error: null } : { fulfillment_error: message.slice(0, 500) }).eq("id", o.id);
    await logShopify(db, { kind: "FULFILLMENT", ok, message: `${o.name}: ${message}`, orders: ok ? 1 : 0, details: { awb: s.awb, company } });
    return { ok, message };
  };

  try {
    const client = opts.client ?? shopifyClient();
    const gid = `gid://shopify/Order/${o.shopify_id}`;
    const data = await client.graphql<{ order: { fulfillmentOrders: { nodes: { id: string; status: string }[] } } | null }>(FULFILLMENT_ORDERS_QUERY, { id: gid });
    if (!data.order) return save(false, "Shopify doesn't know this order any more.");
    const open = data.order.fulfillmentOrders.nodes.filter((f) => FULFILLABLE.has(f.status)).map((f) => f.id);
    if (!open.length) return save(false, "Nothing left to fulfil in Shopify (already fulfilled, cancelled or on hold there).");
    const res = await client.graphql<{ fulfillmentCreate: { fulfillment: { id: string; status: string } | null; userErrors: { message: string }[] } }>(FULFILLMENT_CREATE, { fulfillment: fulfillmentInput(open, { awb: s.awb, company, url }) });
    const err = res.fulfillmentCreate.userErrors[0]?.message;
    if (err || !res.fulfillmentCreate.fulfillment) return save(false, `Shopify refused the fulfillment: ${err ?? "no fulfillment returned"}`);
    return save(true, `marked as shipped in Shopify (AWB ${s.awb}, ${company}); the customer was notified`);
  } catch (e) {
    return save(false, e instanceof Error ? e.message : String(e));
  }
}
