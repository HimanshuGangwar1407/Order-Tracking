/**
 * Shopify connection settings, from environment variables only (never the database, never the
 * browser). Two ways to connect, see SHOPIFY_SETUP.md:
 * - Dev Dashboard app (current Shopify way): SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET; the app
 *   gets a 24-hour access token with the client credentials grant.
 * - Older admin-created custom app: SHOPIFY_ADMIN_ACCESS_TOKEN (shpat_…).
 * Webhooks are signed with the app's client secret; SHOPIFY_WEBHOOK_SECRET overrides it (needed
 * for admin-created apps: their API secret key, which signs webhooks registered through the API).
 */
export const SHOPIFY_API_VERSION = "2026-10";

export const SHOPIFY_ENV_NAMES = {
  domain: "SHOPIFY_STORE_DOMAIN",
  clientId: "SHOPIFY_CLIENT_ID",
  clientSecret: "SHOPIFY_CLIENT_SECRET",
  adminToken: "SHOPIFY_ADMIN_ACCESS_TOKEN",
  webhookSecret: "SHOPIFY_WEBHOOK_SECRET",
} as const;

/** The scopes the app needs (Dev Dashboard → app → Versions → Scopes). */
export const SHOPIFY_SCOPES = [
  "read_orders",
  "read_customers",
  "read_products",
  "read_fulfillments",
  "write_fulfillments",
  "read_merchant_managed_fulfillment_orders",
  "write_merchant_managed_fulfillment_orders",
] as const;
/** Only for the 90-day first import: orders older than 60 days. */
export const SHOPIFY_OPTIONAL_SCOPES = ["read_all_orders"] as const;

export interface ShopifyConfig {
  /** your-store.myshopify.com */
  domain: string;
  clientId: string | null;
  clientSecret: string | null;
  adminToken: string | null;
  webhookSecret: string | null;
  mode: "client_credentials" | "admin_token";
}

const clean = (v: string | undefined) => {
  const t = v?.trim();
  return t ? t : null;
};

/** "https://My-Store.myshopify.com/" → "my-store.myshopify.com"; null when not a myshopify domain. */
export function normalizeShopDomain(value: string | null | undefined): string | null {
  const d = (value ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(d) ? d : null;
}

export interface ShopifyEnvStatus {
  configured: boolean;
  mode: ShopifyConfig["mode"] | null;
  /** Variable names that still need a value (names only, never values). */
  missing: string[];
  problem: string | null;
}

export function shopifyEnvStatus(env: NodeJS.ProcessEnv = process.env): ShopifyEnvStatus {
  const rawDomain = clean(env[SHOPIFY_ENV_NAMES.domain]);
  const domain = normalizeShopDomain(rawDomain);
  const clientId = clean(env[SHOPIFY_ENV_NAMES.clientId]);
  const clientSecret = clean(env[SHOPIFY_ENV_NAMES.clientSecret]);
  const adminToken = clean(env[SHOPIFY_ENV_NAMES.adminToken]);
  const missing: string[] = [];
  if (!rawDomain) missing.push(SHOPIFY_ENV_NAMES.domain);
  const mode = clientId && clientSecret ? "client_credentials" : adminToken ? "admin_token" : null;
  if (!mode) {
    if (!clientId) missing.push(SHOPIFY_ENV_NAMES.clientId);
    if (!clientSecret) missing.push(SHOPIFY_ENV_NAMES.clientSecret);
  }
  const problem = rawDomain && !domain ? `${SHOPIFY_ENV_NAMES.domain} must be your store's .myshopify.com address (e.g. my-store.myshopify.com)` : null;
  return { configured: !missing.length && !problem, mode, missing, problem };
}

export function readShopifyConfig(env: NodeJS.ProcessEnv = process.env): ShopifyConfig | null {
  const status = shopifyEnvStatus(env);
  if (!status.configured || !status.mode) return null;
  return {
    domain: normalizeShopDomain(env[SHOPIFY_ENV_NAMES.domain])!,
    clientId: clean(env[SHOPIFY_ENV_NAMES.clientId]),
    clientSecret: clean(env[SHOPIFY_ENV_NAMES.clientSecret]),
    adminToken: clean(env[SHOPIFY_ENV_NAMES.adminToken]),
    webhookSecret: clean(env[SHOPIFY_ENV_NAMES.webhookSecret]),
    mode: status.mode,
  };
}

/** The secret webhooks are signed with: SHOPIFY_WEBHOOK_SECRET, else the client secret. */
export function webhookSigningSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  return clean(env[SHOPIFY_ENV_NAMES.webhookSecret]) ?? clean(env[SHOPIFY_ENV_NAMES.clientSecret]);
}
