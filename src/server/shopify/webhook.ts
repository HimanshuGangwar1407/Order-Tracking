import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Shopify webhook signature: base64 HMAC-SHA256 of the raw request body, keyed with the app's
 * client secret, in the X-Shopify-Hmac-SHA256 header. Constant-time comparison; any malformed
 * or missing value is simply invalid.
 */
export function verifyShopifyHmac(rawBody: string | Buffer, header: string | null | undefined, secret: string | null | undefined): boolean {
  if (!header || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  let given: Buffer;
  try {
    given = Buffer.from(header.trim(), "base64");
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const ORDER_TOPICS = ["orders/create", "orders/updated", "orders/cancelled"] as const;
export type OrderTopic = (typeof ORDER_TOPICS)[number];
export const isOrderTopic = (t: string | null): t is OrderTopic => (ORDER_TOPICS as readonly string[]).includes(t ?? "");

/** The order id in an orders/* webhook body ({ "id": 450789469, ... }). */
export function webhookOrderId(body: unknown): number | null {
  const id = (body as { id?: unknown } | null)?.id;
  const n = typeof id === "number" ? id : typeof id === "string" && /^\d+$/.test(id) ? Number(id) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
