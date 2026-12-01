import { z } from "zod";
import { courierFetch, readJson } from "../http";
import type { CourierCredentials } from "../types";
import { CourierError, CourierNotConfigured } from "../types";
import { shipwayToken } from "./adapter";

/**
 * Shipway "GET Orders" (`GET /api/getorders`, docs: "Orders using diff parameter"): the orders in
 * the Shipway account, 100 per page, filtered by `date_from` / `date_to` (yyyy-mm-dd) and `page`.
 * Used to import Shipway shipments into the app (src/server/imports/shipway-orders.ts).
 *
 * Verified live: without a date filter it only returns a recent window, so always send dates.
 * "No orders" is `{"success":1,"message":"No order found"}` (a sentence instead of a list).
 */
export const SHIPWAY_ORDERS_PAGE_SIZE = 100;

const text = z.union([z.string(), z.number()]).transform(String).nullish();

export const shipwayOrderProductSchema = z.looseObject({
  product: z.string().nullish(),
  product_code: text, // SKU (PUSH Orders docs)
  product_quantity: text, // quantity (PUSH Orders docs)
  price: text,
  hsn_code: text,
});

export const shipwayOrderSchema = z.looseObject({
  order_id: z.union([z.string(), z.number()]).transform(String),
  invoice_number: text,
  order_total: text,
  payment_method: z.string().nullish(),
  tracking_number: text,
  name: z.string().nullish(), // carrier name, e.g. "bluedart"
  carrier_title: z.string().nullish(),
  carrier_id: text,
  status: z.string().nullish(), // order status O / A / E / G
  shipment_status: text,
  order_date: z.string().nullish(),
  email: z.string().nullish(),
  s_firstname: z.string().nullish(),
  s_lastname: z.string().nullish(),
  s_address: z.string().nullish(),
  s_address_2: z.string().nullish(),
  s_city: z.string().nullish(),
  s_state: z.string().nullish(),
  s_country: z.string().nullish(),
  s_zipcode: text,
  s_phone: text,
  b_firstname: z.string().nullish(),
  b_lastname: z.string().nullish(),
  b_address: z.string().nullish(),
  b_address_2: z.string().nullish(),
  b_city: z.string().nullish(),
  b_state: z.string().nullish(),
  b_country: z.string().nullish(),
  b_zipcode: text,
  b_phone: text,
  weight: text, // grams (PUSH Orders docs)
  box_length: text, // cm
  box_breadth: text,
  box_height: text,
  products: z.array(shipwayOrderProductSchema).nullish(),
});
export type ShipwayOrder = z.infer<typeof shipwayOrderSchema>;

const ordersResponseSchema = z.looseObject({
  success: z.union([z.number(), z.boolean(), z.string()]),
  error: z.string().nullish(),
  message: z.unknown(),
});

export interface ShipwayOrdersPage {
  orders: ShipwayOrder[];
  /** Orders Shipway returned that didn't match the documented shape (skipped, counted). */
  invalid: number;
}

export async function fetchShipwayOrdersPage(
  credentials: CourierCredentials,
  params: { dateFrom: string; dateTo: string; page: number },
  options: { fetch?: typeof fetch } = {},
): Promise<ShipwayOrdersPage> {
  const { baseUrl } = credentials;
  const apiToken = shipwayToken(credentials);
  if (!apiToken || !baseUrl) {
    throw new CourierNotConfigured("shipway", "Shipway is not configured: set SHIPWAY_USERNAME + SHIPWAY_PASSWORD (or SHIPWAY_API_TOKEN) and SHIPWAY_BASE_URL");
  }
  const query = new URLSearchParams({ date_from: params.dateFrom, date_to: params.dateTo, page: String(params.page) });
  const response = await courierFetch({
    courier: "shipway",
    url: `${baseUrl}/api/getorders?${query}`,
    headers: { Authorization: `Basic ${apiToken}` },
    fetch: options.fetch,
  });
  const body = await readJson(response, ordersResponseSchema, "shipway", (b) =>
    b && typeof b === "object" && typeof (b as { message?: unknown }).message === "string" ? (b as { message: string }).message : null,
  );
  if (body.success === 0 || body.success === false || body.success === "0") {
    throw new CourierError(`shipway: ${body.error || "getorders failed"}`, "shipway", { retryable: false });
  }
  if (!Array.isArray(body.message)) return { orders: [], invalid: 0 }; // "No order found"
  const orders: ShipwayOrder[] = [];
  let invalid = 0;
  for (const raw of body.message) {
    const parsed = shipwayOrderSchema.safeParse(raw);
    if (parsed.success) orders.push(parsed.data);
    else invalid++;
  }
  return { orders, invalid };
}
