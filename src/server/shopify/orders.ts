/**
 * Shopify order (GraphQL Admin API node) → our row (pure: unit-tested).
 */
import { z } from "zod";
import { gidNumber } from "@/lib/shopify/client";

const money = z.object({ shopMoney: z.object({ amount: z.union([z.string(), z.number()]), currencyCode: z.string().optional() }) }).nullish();
const str = z.string().nullish();

export const shopifyOrderNodeSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  cancelledAt: str,
  displayFinancialStatus: str,
  displayFulfillmentStatus: str,
  paymentGatewayNames: z.array(z.string()).nullish(),
  currencyCode: str,
  tags: z.array(z.string()).nullish(),
  note: str,
  email: str,
  phone: str,
  currentSubtotalPriceSet: money,
  currentTotalPriceSet: money,
  totalOutstandingSet: money,
  currentTotalDiscountsSet: money,
  currentShippingPriceSet: money,
  currentTotalTaxSet: money,
  totalPriceSet: money,
  taxesIncluded: z.boolean().nullish(),
  test: z.boolean().nullish(),
  totalDiscountsSet: money,
  totalShippingPriceSet: money,
  fulfillments: z.array(z.looseObject({ createdAt: str, trackingInfo: z.array(z.looseObject({ number: str, company: str })).nullish() })).nullish(),
  refunds: z
    .array(
      z.looseObject({
        id: z.string(),
        createdAt: z.string(),
        note: str,
        totalRefundedSet: money,
        refundLineItems: z.object({ nodes: z.array(z.looseObject({ quantity: z.number(), subtotalSet: money, lineItem: z.looseObject({ id: z.string(), sku: str, title: z.string() }).nullish() })) }).nullish(),
      }),
    )
    .nullish(),
  customer: z.object({ firstName: str, lastName: str, defaultEmailAddress: z.object({ emailAddress: str }).nullish(), defaultPhoneNumber: z.object({ phoneNumber: str }).nullish() }).nullish(),
  shippingAddress: z.object({ name: str, firstName: str, lastName: str, phone: str, address1: str, address2: str, city: str, province: str, zip: str, countryCodeV2: str }).nullish(),
  lineItems: z
    .object({
      nodes: z.array(
        z.looseObject({
          id: z.string(),
          title: z.string(),
          variantTitle: str,
          sku: str,
          quantity: z.number(),
          requiresShipping: z.boolean().nullish(),
          currentQuantity: z.number().nullish(),
          unfulfilledQuantity: z.number().nullish(),
          originalUnitPriceSet: money,
          weight: z.object({ unit: z.string(), value: z.number() }).nullish(),
        }),
      ),
    })
    .nullish(),
});
export type ShopifyOrderNode = z.infer<typeof shopifyOrderNodeSchema>;

export interface ShopifyOrderRow {
  shopify_id: number;
  name: string;
  order_number: number | null;
  ordered_at: string;
  shopify_updated_at: string;
  financial_status: string | null;
  fulfillment_status: string | null;
  payment_gateways: string[];
  payment_type: "PREPAID" | "COD";
  currency: string;
  subtotal: number | null;
  total: number;
  cod_amount: number | null;
  /** Selling side for delivery analytics: current values (after refunds / returns / edits). */
  discount: number | null;
  shipping_charged: number | null;
  tax_total: number | null;
  taxes_included: boolean | null;
  /** Charged when the order was placed (gateway fees are on this). */
  original_total: number | null;
  /** As ordered (analytics): Σ original unit price × quantity, all discounts, shipping. Not reduced by refunds. */
  is_test: boolean;
  gross_sales: number;
  discounts_ordered: number;
  shipping_ordered: number;
  /** AWBs on the order's fulfillments, and which carrier Shopify names for each. */
  fulfillment_awbs: string[];
  fulfillment_tracking: { awb: string; company: string | null; at: string | null }[];
  refunded_total: number;
  tags: string[];
  note: string | null;
  cancelled_at: string | null;
  customer_name: string | null;
  email: string | null;
  phone: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  total_weight_kg: number | null;
}

export interface ShopifyItemRow {
  shopify_line_id: number;
  product_title: string;
  variant_title: string | null;
  sku: string | null;
  quantity: number;
  unit_price: number;
  unit_weight_kg: number | null;
  /** Quantity fulfilled so far, and still on the order after refunds / edits. */
  fulfilled_qty: number | null;
  current_qty: number | null;
}

export interface ShopifyRefundRow {
  shopify_refund_id: number;
  refunded_at: string;
  amount: number;
  note: string | null;
  items: { shopify_line_id: number | null; sku: string | null; product_title: string | null; quantity: number; amount: number }[];
}

/** A tracking number as couriers compare it: no spaces, upper case. */
export const normAwb = (awb: string) => awb.replace(/\s+/g, "").toUpperCase();

const amount = (m: z.infer<typeof money>) => {
  const n = Number(m?.shopMoney.amount);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
const text = (v: string | null | undefined) => {
  const t = v?.trim();
  return t ? t : null;
};

/** Weight in kg from Shopify's { unit, value } (GRAMS, KILOGRAMS, OUNCES, POUNDS). */
export function weightKg(w: { unit: string; value: number } | null | undefined): number | null {
  if (!w || !Number.isFinite(w.value) || w.value <= 0) return null;
  const factor = { GRAMS: 0.001, KILOGRAMS: 1, OUNCES: 0.028349523125, POUNDS: 0.45359237 }[w.unit.toUpperCase()];
  return factor ? Math.round(w.value * factor * 1000) / 1000 : null;
}

/**
 * COD: the order was placed with a cash-on-delivery method. Shopify's manual COD method is called
 * "Cash on Delivery (COD)"; Indian COD apps use names with "COD" or "cash on delivery".
 */
export function isCodGateway(gateways: string[]): boolean {
  return gateways.some((g) => /cash\s*on\s*delivery|\bcod\b/i.test(g));
}

/** Indian mobile numbers to 10 digits ("+91 98765 43210" → "9876543210"); others unchanged. */
export function cleanPhone(v: string | null | undefined): string | null {
  const t = text(v);
  if (!t) return null;
  const digits = t.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits.length >= 10 ? digits : t;
}

export function mapShopifyOrder(node: ShopifyOrderNode): { order: ShopifyOrderRow; items: ShopifyItemRow[]; refunds: ShopifyRefundRow[] } {
  const id = gidNumber(node.id);
  if (!id) throw new Error(`Unexpected Shopify order id ${node.id}`);
  const gateways = node.paymentGatewayNames ?? [];
  const cod = isCodGateway(gateways);
  const total = amount(node.currentTotalPriceSet) ?? 0;
  const outstanding = amount(node.totalOutstandingSet);
  const a = node.shippingAddress;
  const c = node.customer;
  const items = (node.lineItems?.nodes ?? [])
    .filter((l) => l.requiresShipping !== false)
    .map((l) => ({
      shopify_line_id: gidNumber(l.id)!,
      product_title: l.title,
      variant_title: text(l.variantTitle) && l.variantTitle !== "Default Title" ? text(l.variantTitle) : null,
      sku: text(l.sku),
      quantity: l.quantity,
      unit_price: amount(l.originalUnitPriceSet) ?? 0,
      unit_weight_kg: weightKg(l.weight),
      fulfilled_qty: typeof l.unfulfilledQuantity === "number" ? Math.max(0, l.quantity - l.unfulfilledQuantity) : null,
      current_qty: typeof l.currentQuantity === "number" ? l.currentQuantity : null,
    }));
  // Gross sales as Shopify reports it: every line (shipping or not) at its original price × quantity ordered.
  const gross = Math.round((node.lineItems?.nodes ?? []).reduce((n, l) => n + (amount(l.originalUnitPriceSet) ?? 0) * l.quantity, 0) * 100) / 100;
  const tracking = (node.fulfillments ?? []).flatMap((f) => (f.trackingInfo ?? []).filter((ti) => text(ti.number)).map((ti) => ({ awb: normAwb(ti.number!), company: text(ti.company), at: text(f.createdAt) })));
  const refunds: ShopifyRefundRow[] = (node.refunds ?? []).map((r) => ({
    shopify_refund_id: gidNumber(r.id)!,
    refunded_at: r.createdAt,
    amount: amount(r.totalRefundedSet) ?? 0,
    note: text(r.note),
    items: (r.refundLineItems?.nodes ?? []).map((x) => ({ shopify_line_id: x.lineItem ? gidNumber(x.lineItem.id) : null, sku: text(x.lineItem?.sku), product_title: x.lineItem?.title ?? null, quantity: x.quantity, amount: amount(x.subtotalSet) ?? 0 })),
  }));
  const weights = items.filter((i) => i.unit_weight_kg !== null);
  const totalWeight = weights.length ? Math.round(weights.reduce((n, i) => n + i.unit_weight_kg! * i.quantity, 0) * 1000) / 1000 : null;
  const name = text(a?.name) ?? ([a?.firstName, a?.lastName].map(text).filter(Boolean).join(" ") || [c?.firstName, c?.lastName].map(text).filter(Boolean).join(" ") || null);
  return {
    order: {
      shopify_id: id,
      name: node.name,
      order_number: Number(/\d+/.exec(node.name)?.[0]) || null,
      ordered_at: node.createdAt,
      shopify_updated_at: node.updatedAt,
      financial_status: text(node.displayFinancialStatus),
      fulfillment_status: text(node.displayFulfillmentStatus),
      payment_gateways: gateways,
      payment_type: cod ? "COD" : "PREPAID",
      currency: (node.currentTotalPriceSet?.shopMoney.currencyCode ?? node.currencyCode ?? "INR").slice(0, 3),
      subtotal: amount(node.currentSubtotalPriceSet),
      total,
      // What the courier collects: the amount still unpaid (all of it for a plain COD order).
      cod_amount: cod ? (outstanding !== null && outstanding > 0 ? outstanding : total) : null,
      discount: amount(node.currentTotalDiscountsSet),
      shipping_charged: amount(node.currentShippingPriceSet),
      tax_total: amount(node.currentTotalTaxSet),
      taxes_included: node.taxesIncluded ?? null,
      original_total: amount(node.totalPriceSet),
      is_test: node.test === true,
      gross_sales: gross,
      discounts_ordered: amount(node.totalDiscountsSet) ?? 0,
      shipping_ordered: amount(node.totalShippingPriceSet) ?? 0,
      fulfillment_awbs: [...new Set(tracking.map((x) => x.awb))],
      fulfillment_tracking: tracking,
      refunded_total: Math.round(refunds.reduce((n, r) => n + r.amount, 0) * 100) / 100,
      tags: node.tags ?? [],
      note: text(node.note),
      cancelled_at: text(node.cancelledAt),
      customer_name: name,
      email: text(node.email) ?? text(c?.defaultEmailAddress?.emailAddress),
      phone: cleanPhone(a?.phone) ?? cleanPhone(node.phone) ?? cleanPhone(c?.defaultPhoneNumber?.phoneNumber),
      address1: text(a?.address1),
      address2: text(a?.address2),
      city: text(a?.city),
      state: text(a?.province),
      postal_code: text(a?.zip)?.replace(/\s+/g, "") ?? null,
      country: text(a?.countryCodeV2)?.slice(0, 2) ?? null,
      total_weight_kg: totalWeight,
    },
    items,
    refunds,
  };
}

/** List status: cancelled, shipped (booked here, matched to a shipment, or fulfilled in Shopify) or unshipped. */
export function shippingState(o: { cancelled_at: string | null; shipment_id: string | null; fulfillment_status: string | null }): "cancelled" | "shipped" | "unshipped" {
  if (o.cancelled_at) return "cancelled";
  if (o.shipment_id || /^(FULFILLED|PARTIALLY_FULFILLED|IN_PROGRESS)$/i.test(o.fulfillment_status ?? "")) return "shipped";
  return "unshipped";
}

/** Order numbers a shipment imported from Shipway etc. may carry for this order: "1614", "#1614". */
export function orderNoCandidates(name: string): string[] {
  const bare = name.replace(/^#/, "").trim();
  return [...new Set([name.trim(), bare, `#${bare}`])].filter(Boolean);
}

/**
 * The Shopify order number a courier order reference points at: "#1614", "1614", "1614_538" (Shipway
 * adds "_<n>" to re-shipped / split orders), " 1614 ". Null when it isn't a plain order number.
 */
export function orderNumberFromReference(ref: string | null | undefined): number | null {
  const m = /^\s*#?\s*(\d{1,10})(?:_\d+)?\s*$/.exec(ref ?? "");
  return m ? Number(m[1]) : null;
}
