import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearShopifyTokenCache } from "@/lib/shopify/client";
import { fakeDb, orderNode, type Row } from "@/server/shopify/test-helpers";

// The route talks to the database through the admin client: an in-memory one here.
let tables: Record<string, Row[]>;
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => fakeDb(tables) }));

const SECRET = "test-client-secret";
const body = JSON.stringify({ id: 5800000000001, name: "#1001", updated_at: "2026-12-01T11:30:00+05:30" });
const sign = (b: string, s = SECRET) => createHmac("sha256", s).update(b).digest("base64");

function request(b: string, headers: Record<string, string>) {
  return new Request("https://app.example.com/api/webhooks/shopify", { method: "POST", body: b, headers: { "content-type": "application/json", "x-shopify-topic": "orders/create", "x-shopify-shop-domain": "acme.myshopify.com", ...headers } });
}

describe("POST /api/webhooks/shopify", () => {
  const fetchMock = vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith("/admin/oauth/access_token")) return Response.json({ access_token: "tok", expires_in: 86399 });
    return Response.json({ data: { order: orderNode() } });
  });

  beforeEach(() => {
    tables = { shopify_state: [{ id: true }] };
    clearShopifyTokenCache();
    vi.stubEnv("SHOPIFY_STORE_DOMAIN", "acme.myshopify.com");
    vi.stubEnv("SHOPIFY_CLIENT_ID", "cid");
    vi.stubEnv("SHOPIFY_CLIENT_SECRET", SECRET);
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("saves the order for a valid signature, and handles a repeated delivery only once", async () => {
    const { POST } = await import("./route");
    const res = await POST(request(body, { "x-shopify-hmac-sha256": sign(body), "x-shopify-webhook-id": "wh-1" }) as never);
    expect(res.status).toBe(200);
    expect(tables.shopify_orders).toHaveLength(1);
    expect(tables.shopify_orders![0]).toMatchObject({ name: "#1001", payment_type: "COD", cod_amount: 1447, customer_name: "Asha Rao", postal_code: "560001", total_weight_kg: 2.35 });
    expect(tables.shopify_order_items).toHaveLength(2);
    expect(tables.shopify_webhook_deliveries![0]).toMatchObject({ webhook_id: "wh-1", topic: "orders/create" });
    expect(tables.shopify_sync_log!.at(-1)).toMatchObject({ kind: "WEBHOOK", ok: true });

    const graphqlCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("graphql")).length;
    const again = await POST(request(body, { "x-shopify-hmac-sha256": sign(body), "x-shopify-webhook-id": "wh-1" }) as never);
    expect(await again.json()).toEqual({ duplicate: true });
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("graphql")).length).toBe(graphqlCalls);
    expect(tables.shopify_orders).toHaveLength(1);
  });

  it("rejects a wrong, missing or tampered signature with 401 and logs it, without saving anything", async () => {
    const { POST } = await import("./route");
    const cases: [string, Record<string, string>][] = [
      [body, { "x-shopify-hmac-sha256": sign(body, "wrong-secret") }], // signed with another secret
      [body, {}], // no signature
      [body.replace("1001", "9999"), { "x-shopify-hmac-sha256": sign(body) }], // body changed after signing
    ];
    for (const [b, headers] of cases) {
      const res = await POST(request(b, headers) as never);
      expect(res.status).toBe(401);
    }
    expect(tables.shopify_orders ?? []).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tables.shopify_sync_log!.every((l) => l.kind === "WEBHOOK" && l.ok === false && /Rejected/.test(String(l.message)))).toBe(true);
  });

  it("rejects a signed webhook from another shop", async () => {
    const { POST } = await import("./route");
    const res = await POST(request(body, { "x-shopify-hmac-sha256": sign(body), "x-shopify-shop-domain": "other.myshopify.com" }) as never);
    expect(res.status).toBe(401);
  });

  it("accepts the store's permanent myshopify name saved by Test connection", async () => {
    const { POST } = await import("./route");
    tables.shopify_state = [{ id: true, shop_domain: "abc123-q5.myshopify.com" }];
    const res = await POST(request(body, { "x-shopify-hmac-sha256": sign(body), "x-shopify-webhook-id": "wh-3", "x-shopify-shop-domain": "abc123-q5.myshopify.com" }) as never);
    expect(res.status).toBe(200);
  });

  it("answers 500 (so Shopify retries) when the order can't be read, and processes the retry", async () => {
    const { POST } = await import("./route");
    fetchMock.mockImplementationOnce(async () => Response.json({ access_token: "tok", expires_in: 86399 })).mockImplementationOnce(async () => new Response("bad", { status: 403 }));
    const first = await POST(request(body, { "x-shopify-hmac-sha256": sign(body), "x-shopify-webhook-id": "wh-2" }) as never);
    expect(first.status).toBe(500);
    expect(tables.shopify_webhook_deliveries![0]!.error).toMatch(/403/);
    const retry = await POST(request(body, { "x-shopify-hmac-sha256": sign(body), "x-shopify-webhook-id": "wh-2" }) as never);
    expect(retry.status).toBe(200);
    expect(tables.shopify_orders).toHaveLength(1);
  });
});
