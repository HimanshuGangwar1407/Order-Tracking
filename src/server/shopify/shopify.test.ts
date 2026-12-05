import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { clearShopifyTokenCache, createShopifyClient, gidNumber, throttleWaitMs } from "@/lib/shopify/client";
import { normalizeShopDomain, readShopifyConfig, shopifyEnvStatus, webhookSigningSecret } from "@/lib/shopify/config";
import { serviceMode } from "@/server/shipping/rank";
import { quoteCacheKey } from "@/server/shipping/quote-cache";
import { fulfillmentInput } from "./fulfill";
import { cleanPhone, isCodGateway, mapShopifyOrder, orderNoCandidates, orderNumberFromReference, shippingState, shopifyOrderNodeSchema, weightKg } from "./orders";
import { missingScopes } from "./setup";
import { syncQuery, syncShopifyOrders } from "./sync";
import { verifyShopifyHmac, webhookOrderId } from "./webhook";
import { fakeDb, orderNode, type Row } from "./test-helpers";

describe("Shopify order mapping", () => {
  it("maps a COD order with customer, address, items and total weight", () => {
    const { order, items } = mapShopifyOrder(shopifyOrderNodeSchema.parse(orderNode()));
    expect(order).toMatchObject({
      shopify_id: 5800000000001,
      name: "#1001",
      order_number: 1001,
      payment_type: "COD",
      total: 1447,
      cod_amount: 1447,
      customer_name: "Asha Rao",
      phone: "9876543210",
      email: "asha@example.com",
      address1: "12 MG Road",
      city: "Bengaluru",
      state: "Karnataka",
      postal_code: "560001",
      country: "IN",
      tags: ["whatsapp"],
      financial_status: "PENDING",
      fulfillment_status: "UNFULFILLED",
    });
    // 2 × 1.1 kg + 1 × 0.15 kg; the gift card needs no shipping and is left out.
    expect(order.total_weight_kg).toBe(2.35);
    expect(items).toEqual([
      { shopify_line_id: 11, product_title: "Dutchcal Gold", variant_title: "1 L", sku: "DCG-1L", quantity: 2, unit_price: 599, unit_weight_kg: 1.1, fulfilled_qty: null, current_qty: null },
      { shopify_line_id: 12, product_title: "Measuring cup", variant_title: null, sku: "CUP", quantity: 1, unit_price: 200, unit_weight_kg: 0.15, fulfilled_qty: null, current_qty: null },
    ]);
  });

  it("analytics fields: as-ordered gross / discounts / shipping, test flag, fulfillment AWBs, refunds on their own date", () => {
    const node = orderNode({
      test: false,
      totalDiscountsSet: { shopMoney: { amount: "100.0" } },
      totalShippingPriceSet: { shopMoney: { amount: "49.0" } },
      fulfillments: [{ createdAt: "2026-12-02T08:00:00Z", trackingInfo: [{ number: "5980 7310004163", company: "Delhivery" }, { number: null, company: "x" }] }],
      refunds: [{ id: "gid://shopify/Refund/77", createdAt: "2026-12-10T09:00:00Z", note: "Damaged", totalRefundedSet: { shopMoney: { amount: "599.0" } }, refundLineItems: { nodes: [{ quantity: 1, subtotalSet: { shopMoney: { amount: "599.0" } }, lineItem: { id: "gid://shopify/LineItem/11", sku: "DCG-1L", title: "Dutchcal Gold" } }] } }],
      lineItems: { nodes: [{ id: "gid://shopify/LineItem/11", title: "Dutchcal Gold", variantTitle: "1 L", sku: "DCG-1L", quantity: 2, currentQuantity: 1, unfulfilledQuantity: 0, requiresShipping: true, originalUnitPriceSet: { shopMoney: { amount: "599.0" } }, weight: null }, { id: "gid://shopify/LineItem/13", title: "Gift card", variantTitle: null, sku: null, quantity: 1, requiresShipping: false, originalUnitPriceSet: { shopMoney: { amount: "100.0" } }, weight: null }] },
    });
    const { order, items, refunds } = mapShopifyOrder(shopifyOrderNodeSchema.parse(node));
    // Gross sales count every line, shippable or not: 2 × 599 + 100.
    expect(order).toMatchObject({ is_test: false, gross_sales: 1298, discounts_ordered: 100, shipping_ordered: 49, fulfillment_awbs: ["59807310004163"], refunded_total: 599 });
    expect(order.fulfillment_tracking).toEqual([{ awb: "59807310004163", company: "Delhivery", at: "2026-12-02T08:00:00Z" }]);
    expect(items[0]).toMatchObject({ fulfilled_qty: 2, current_qty: 1 });
    expect(refunds).toEqual([{ shopify_refund_id: 77, refunded_at: "2026-12-10T09:00:00Z", amount: 599, note: "Damaged", items: [{ shopify_line_id: 11, sku: "DCG-1L", product_title: "Dutchcal Gold", quantity: 1, amount: 599 }] }]);
    expect(mapShopifyOrder(shopifyOrderNodeSchema.parse(orderNode({ test: true }))).order.is_test).toBe(true);
  });

  it("order references: #, bare, Shipway's _n suffix; anything else is not an order number", () => {
    expect(["#1614", "1614", " 1614 ", "1688_538", "# 1614"].map(orderNumberFromReference)).toEqual([1614, 1614, 1614, 1688, 1614]);
    expect(["INV-77", "", null, "1614-A", "12_34_56"].map(orderNumberFromReference)).toEqual([null, null, null, null, null]);
  });

  it("maps a prepaid order (no COD amount) and a partly paid COD order (collect what's outstanding)", () => {
    const prepaid = mapShopifyOrder(shopifyOrderNodeSchema.parse(orderNode({ paymentGatewayNames: ["Razorpay Secure"], displayFinancialStatus: "PAID", totalOutstandingSet: { shopMoney: { amount: "0.0" } } }))).order;
    expect(prepaid).toMatchObject({ payment_type: "PREPAID", cod_amount: null, financial_status: "PAID" });
    const partly = mapShopifyOrder(shopifyOrderNodeSchema.parse(orderNode({ totalOutstandingSet: { shopMoney: { amount: "1000.0" } } }))).order;
    expect(partly.cod_amount).toBe(1000);
  });

  it("falls back to the customer's name and phone when the address has none; no weights → null", () => {
    const { order } = mapShopifyOrder(
      shopifyOrderNodeSchema.parse(
        orderNode({ shippingAddress: { name: null, firstName: null, lastName: null, phone: null, address1: "x", address2: null, city: "Pune", province: null, zip: "411001", countryCodeV2: "IN" }, lineItems: { nodes: [{ id: "gid://shopify/LineItem/1", title: "A", variantTitle: null, sku: "A", quantity: 1, requiresShipping: true, originalUnitPriceSet: null, weight: null }] } }),
      ),
    );
    expect(order).toMatchObject({ customer_name: "Asha Rao", phone: "9876543210", total_weight_kg: null });
  });

  it("knows COD gateways, weight units, Indian phones, shipping state and order numbers", () => {
    expect(isCodGateway(["Cash on Delivery (COD)"])).toBe(true);
    expect(isCodGateway(["GoKwik COD"])).toBe(true);
    expect(isCodGateway(["shopify_payments", "Razorpay"])).toBe(false);
    expect(weightKg({ unit: "POUNDS", value: 1 })).toBe(0.454);
    expect(weightKg({ unit: "OUNCES", value: 16 })).toBe(0.454);
    expect(weightKg({ unit: "GRAMS", value: 0 })).toBeNull();
    expect(cleanPhone("+91 98765-43210")).toBe("9876543210");
    expect(cleanPhone("09876543210")).toBe("9876543210");
    expect(shippingState({ cancelled_at: null, shipment_id: null, fulfillment_status: "UNFULFILLED" })).toBe("unshipped");
    expect(shippingState({ cancelled_at: null, shipment_id: "s", fulfillment_status: "UNFULFILLED" })).toBe("shipped");
    expect(shippingState({ cancelled_at: null, shipment_id: null, fulfillment_status: "FULFILLED" })).toBe("shipped");
    expect(shippingState({ cancelled_at: "2026-12-01T00:00:00Z", shipment_id: "s", fulfillment_status: "FULFILLED" })).toBe("cancelled");
    expect(orderNoCandidates("#1614")).toEqual(["#1614", "1614"]);
    expect(gidNumber("gid://shopify/Order/123")).toBe(123);
    expect(gidNumber("gid://shopify/MailingAddress/5?model_name=CustomerAddress")).toBe(5);
  });
});

describe("Shopify webhooks", () => {
  const secret = "shpss_test_secret";
  const body = JSON.stringify({ id: 5800000000001, name: "#1001", updated_at: "2026-12-01T11:30:00+05:30" });
  const sign = (b: string, s = secret) => createHmac("sha256", s).update(b).digest("base64");

  it("accepts a correctly signed body and rejects tampered, wrongly signed, missing or malformed signatures", () => {
    expect(verifyShopifyHmac(body, sign(body), secret)).toBe(true);
    expect(verifyShopifyHmac(Buffer.from(body), sign(body), secret)).toBe(true);
    expect(verifyShopifyHmac(body.replace("1001", "1002"), sign(body), secret)).toBe(false);
    expect(verifyShopifyHmac(body, sign(body, "another-secret"), secret)).toBe(false);
    expect(verifyShopifyHmac(body, null, secret)).toBe(false);
    expect(verifyShopifyHmac(body, "not base64 !!", secret)).toBe(false);
    expect(verifyShopifyHmac(body, sign(body), null)).toBe(false);
  });

  it("reads the order id from the body", () => {
    expect(webhookOrderId(JSON.parse(body))).toBe(5800000000001);
    expect(webhookOrderId({ id: "42" })).toBe(42);
    expect(webhookOrderId({})).toBeNull();
    expect(webhookOrderId(null)).toBeNull();
  });
});

describe("Shopify configuration", () => {
  it("needs the store domain and client ID + secret (or an admin token); reports names only", () => {
    expect(shopifyEnvStatus({} as NodeJS.ProcessEnv)).toMatchObject({ configured: false, missing: ["SHOPIFY_STORE_DOMAIN", "SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET"] });
    const env = { SHOPIFY_STORE_DOMAIN: "https://My-Store.myshopify.com/", SHOPIFY_CLIENT_ID: "id", SHOPIFY_CLIENT_SECRET: "secret" } as unknown as NodeJS.ProcessEnv;
    expect(shopifyEnvStatus(env)).toMatchObject({ configured: true, mode: "client_credentials" });
    expect(readShopifyConfig(env)?.domain).toBe("my-store.myshopify.com");
    expect(shopifyEnvStatus({ SHOPIFY_STORE_DOMAIN: "shop.example.com", SHOPIFY_ADMIN_ACCESS_TOKEN: "shpat_x" } as unknown as NodeJS.ProcessEnv).configured).toBe(false);
    expect(shopifyEnvStatus({ SHOPIFY_STORE_DOMAIN: "a.myshopify.com", SHOPIFY_ADMIN_ACCESS_TOKEN: "shpat_x" } as unknown as NodeJS.ProcessEnv)).toMatchObject({ configured: true, mode: "admin_token" });
    expect(normalizeShopDomain("evil.com/a.myshopify.com")).toBeNull();
    expect(webhookSigningSecret({ SHOPIFY_CLIENT_SECRET: "c" } as unknown as NodeJS.ProcessEnv)).toBe("c");
    expect(webhookSigningSecret({ SHOPIFY_CLIENT_SECRET: "c", SHOPIFY_WEBHOOK_SECRET: "w" } as unknown as NodeJS.ProcessEnv)).toBe("w");
  });

  it("lists missing scopes (a write scope covers its read scope)", () => {
    expect(missingScopes(["read_orders", "read_customers", "read_products", "write_fulfillments", "write_merchant_managed_fulfillment_orders"])).toEqual([]);
    expect(missingScopes(["read_orders"])).toEqual(["read_customers", "read_products", "read_fulfillments", "write_fulfillments", "read_merchant_managed_fulfillment_orders", "write_merchant_managed_fulfillment_orders"]);
  });
});

describe("Shopify client", () => {
  const config = readShopifyConfig({ SHOPIFY_STORE_DOMAIN: "acme.myshopify.com", SHOPIFY_CLIENT_ID: "cid", SHOPIFY_CLIENT_SECRET: "csecret" } as unknown as NodeJS.ProcessEnv)!;
  beforeEach(() => clearShopifyTokenCache());

  it("gets a token with the client credentials grant, reuses it, and calls the versioned GraphQL endpoint", async () => {
    const calls: { url: string; body: string; headers: Record<string, string> }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body), headers: init.headers as Record<string, string> });
      if (url.endsWith("/admin/oauth/access_token")) return Response.json({ access_token: "tok-1", scope: "read_orders", expires_in: 86399 });
      return Response.json({ data: { shop: { name: "Acme" } } });
    }) as typeof fetch;
    const client = createShopifyClient(config, { fetch: fake });
    expect(await client.graphql("{ shop { name } }")).toEqual({ shop: { name: "Acme" } });
    await client.graphql("{ shop { name } }");
    expect(calls.filter((c) => c.url.endsWith("/access_token"))).toHaveLength(1);
    expect(calls[0]!.body).toBe("grant_type=client_credentials&client_id=cid&client_secret=csecret");
    expect(calls[1]!.url).toBe("https://acme.myshopify.com/admin/api/2026-10/graphql.json");
    expect(calls[1]!.headers["X-Shopify-Access-Token"]).toBe("tok-1");
  });

  it("waits and retries when throttled (GraphQL cost limit and HTTP 429), and gets a new token after a 401", async () => {
    const waits: number[] = [];
    let n = 0;
    const fake = (async (url: string) => {
      if (url.endsWith("/access_token")) return Response.json({ access_token: `tok-${++n}`, expires_in: 86399 });
      const step = (fake as unknown as { step: number }).step++;
      if (step === 0) return Response.json({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }], extensions: { cost: { requestedQueryCost: 202, throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 2, restoreRate: 100 } } } });
      if (step === 1) return new Response("slow down", { status: 429, headers: { "Retry-After": "1" } });
      if (step === 2) return new Response("expired", { status: 401 });
      return Response.json({ data: { ok: true } });
    }) as typeof fetch;
    (fake as unknown as { step: number }).step = 0;
    const client = createShopifyClient(config, { fetch: fake, sleep: async (ms) => void waits.push(ms) });
    expect(await client.graphql("{ ok }")).toEqual({ ok: true });
    expect(waits).toEqual([2250, 1000]); // 200 missing points ÷ 100/s + 250 ms; then Retry-After
    expect(n).toBe(2); // a fresh token after the 401
  });

  it("explains missing scopes and protected customer data errors", async () => {
    const fake = (async (url: string) => (url.endsWith("/access_token") ? Response.json({ access_token: "t", expires_in: 86399 }) : Response.json({ errors: [{ message: "Access denied for orders field.", extensions: { code: "ACCESS_DENIED" } }] }))) as typeof fetch;
    await expect(createShopifyClient(config, { fetch: fake }).graphql("{ orders }")).rejects.toThrow(/missing a scope/);
  });

  it("computes throttle waits from the restore rate or the window reset", () => {
    expect(throttleWaitMs(100, { currentlyAvailable: 50, restoreRate: 50 }, undefined, 0)).toBe(1250);
    expect(throttleWaitMs(5, undefined, "1970-01-01T00:00:03Z", 1000)).toBe(2250);
  });
});

describe("Sending tracking back and comparing rates", () => {
  it("builds a fulfillment that notifies the customer with the AWB, carrier and tracking link", () => {
    expect(fulfillmentInput(["gid://shopify/FulfillmentOrder/1"], { awb: "AWB1", company: "Delhivery", url: "https://x/track/t" })).toEqual({
      lineItemsByFulfillmentOrder: [{ fulfillmentOrderId: "gid://shopify/FulfillmentOrder/1" }],
      trackingInfo: { number: "AWB1", company: "Delhivery", url: "https://x/track/t" },
      notifyCustomer: true,
    });
  });

  it("names the mode of a service", () => {
    expect(serviceMode("Delhivery Surface (2kg)")).toBe("Surface");
    expect(serviceMode("Xpressbees Express")).toBe("Express");
    expect(serviceMode("Bluedart Air")).toBe("Air");
    expect(serviceMode("Ekart", { service: "EXPRESS" })).toBe("Express");
    expect(serviceMode("Amazon")).toBeNull();
  });

  it("caches quotes per route, chargeable weight, payment type and COD amount", () => {
    const base = { originPin: "247661", destPin: "560001", deadKg: 1, paymentType: "PREPAID" as const, declaredValue: 1000 };
    expect(quoteCacheKey(base)).toBe(quoteCacheKey({ ...base, declaredValue: 2000 }));
    expect(quoteCacheKey(base)).toBe(quoteCacheKey({ ...base, deadKg: 0.5, lengthCm: 20, widthCm: 25, heightCm: 10 })); // volumetric 1 kg
    expect(quoteCacheKey(base)).not.toBe(quoteCacheKey({ ...base, destPin: "110001" }));
    expect(quoteCacheKey(base)).not.toBe(quoteCacheKey({ ...base, paymentType: "COD", codAmount: 1000 }));
    expect(quoteCacheKey({ ...base, paymentType: "COD", codAmount: 1000 })).not.toBe(quoteCacheKey({ ...base, paymentType: "COD", codAmount: 1500 }));
  });
});

describe("Shopify backup sync", () => {
  const page = (names: string[], updatedAt: string, next: string | null) => ({
    orders: {
      nodes: names.map((n, i) => orderNode({ id: `gid://shopify/Order/${n}`, name: `#${n}`, updatedAt: `${updatedAt.slice(0, 17)}${String(10 + i).padStart(2, "0")}Z` })),
      pageInfo: { hasNextPage: Boolean(next), endCursor: next },
    },
  });

  it("does nothing before the first import is chosen", async () => {
    const tables = { shopify_state: [{ id: true, sync_cursor: null }] };
    const r = await syncShopifyOrders(fakeDb(tables), { kind: "CRON", client: { graphql: async () => ({}) as never, accessToken: async () => "t" } });
    expect(r).toMatchObject({ ok: true, pages: 0, complete: true });
    expect(r.message).toMatch(/first import/);
  });

  it("reads every page, saves orders and items once, links shipments by order number and moves the cursor", async () => {
    const tables: Record<string, Row[]> = {
      shopify_state: [{ id: true, sync_cursor: "2026-11-01T00:00:00.000Z", import_since: "2026-11-01T00:00:00.000Z" }],
      shipments: [{ id: "ship-1614", order_no: "1614", is_demo: false, current_status: "IN_TRANSIT" }],
    };
    const queries: unknown[] = [];
    const pages = [page(["1612", "1613"], "2026-12-01T06:00:00Z", "c1"), page(["1614"], "2026-12-01T07:00:00Z", null)];
    const client = { graphql: async (_q: string, v?: Record<string, unknown>) => (queries.push(v), pages[queries.length - 1]) as never, accessToken: async () => "t" };
    const db = fakeDb(tables);
    const r = await syncShopifyOrders(db, { kind: "SYNC", client });
    expect(r).toMatchObject({ ok: true, pages: 2, seen: 3, created: 3, updated: 0, complete: true });
    expect(queries).toEqual([
      { first: 50, after: null, query: "updated_at:>='2026-10-31T23:59:00.000Z' AND created_at:>='2026-11-01T00:00:00.000Z'" },
      { first: 50, after: "c1", query: "updated_at:>='2026-10-31T23:59:00.000Z' AND created_at:>='2026-11-01T00:00:00.000Z'" },
    ]);
    expect(tables.shopify_orders).toHaveLength(3);
    expect(tables.shopify_order_items).toHaveLength(6);
    expect(tables.shopify_orders!.find((o) => o.name === "#1614")!.shipment_id).toBe("ship-1614");
    expect(tables.shopify_state![0]!.sync_cursor).toBe("2026-12-01T07:00:10Z");
    expect(tables.shopify_state![0]!.initial_import_done_at).toBeTruthy();
    expect(tables.shopify_sync_log).toHaveLength(1);

    // Running again (webhook + cron overlap, retries): nothing is duplicated or rewritten.
    queries.length = 0;
    const again = await syncShopifyOrders(db, { kind: "CRON", client });
    expect(again).toMatchObject({ created: 0, updated: 0, unchanged: 3 });
    expect(tables.shopify_orders).toHaveLength(3);
    expect(tables.shopify_order_items).toHaveLength(6);
  });

  it("stops at the time budget and resumes from the saved cursor", async () => {
    const tables: Record<string, Row[]> = { shopify_state: [{ id: true, sync_cursor: "2026-11-01T00:00:00.000Z", import_since: null }] };
    let clock = 0;
    const client = { graphql: async () => ((clock += 30_000), page(["1"], "2026-11-20T00:00:00Z", "next")) as never, accessToken: async () => "t" };
    const r = await syncShopifyOrders(fakeDb(tables), { kind: "CRON", client, budgetMs: 45_000, now: () => clock });
    expect(r).toMatchObject({ pages: 2, complete: false });
    expect(r.message).toMatch(/continues on the next run/);
    expect(tables.shopify_state![0]!.sync_cursor).toBe("2026-11-20T00:00:10Z");
    expect(tables.shopify_state![0]!.initial_import_done_at).toBeUndefined();
  });

  it("builds the Shopify search query with a one-minute overlap", () => {
    expect(syncQuery("2026-12-01T10:00:00Z", null)).toBe("updated_at:>='2026-12-01T09:59:00.000Z'");
  });
});
