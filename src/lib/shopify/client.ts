import { SHOPIFY_API_VERSION, type ShopifyConfig } from "./config";

/**
 * Minimal Shopify Admin GraphQL client (server only: it holds the access token).
 * - Access token: the admin token, or the client credentials grant (24 hours; cached per process
 *   and fetched again shortly before it expires, or after a 401).
 * - Rate limits: GraphQL cost limits answer with a THROTTLED error; we wait for the points we need
 *   at the restore rate and retry. HTTP 429 / 5xx and network errors are retried with backoff.
 */
export class ShopifyError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = "ShopifyError";
  }
}

export interface ShopifyClientOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
  maxRetries?: number;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}
const tokenCache = new Map<string, CachedToken>();
/** Tests: forget cached tokens. */
export function clearShopifyTokenCache() {
  tokenCache.clear();
}

interface GraphqlError {
  message: string;
  extensions?: { code?: string; cost?: { requestedQueryCost?: number; currentlyAvailable?: number; windowResetAt?: string } };
}
interface ThrottleStatus {
  maximumAvailable?: number;
  currentlyAvailable?: number;
  restoreRate?: number;
}

export interface ShopifyClient {
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
  accessToken(): Promise<string>;
}

export function createShopifyClient(config: ShopifyConfig, options: ShopifyClientOptions = {}): ShopifyClient {
  const doFetch = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxRetries = options.maxRetries ?? 5;
  const cacheKey = `${config.domain}|${config.clientId ?? "admin"}`;

  async function accessToken(force = false): Promise<string> {
    if (config.mode === "admin_token") return config.adminToken!;
    const cached = tokenCache.get(cacheKey);
    if (!force && cached && cached.expiresAt - 5 * 60_000 > now()) return cached.token;
    let res: Response;
    try {
      res = await doFetch(`https://${config.domain}/admin/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: config.clientId!, client_secret: config.clientSecret! }).toString(),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new ShopifyError(`Couldn't reach ${config.domain}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok) {
      // Shopify names the reason in an HTML error page, e.g. "Oauth error app_not_installed".
      const reason = /oauth error ([a-z_]+)/i.exec(await res.text().catch(() => ""))?.[1];
      const hint =
        reason === "app_not_installed"
          ? " The app isn't installed on this store: open the app in the Dev Dashboard and install it on the store."
          : res.status === 400 || res.status === 401
            ? ` Check SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET, and that the app is installed on this store.${reason ? ` (Shopify: ${reason})` : ""}`
            : "";
      throw new ShopifyError(`Shopify refused the access token request (HTTP ${res.status}).${hint}`, res.status);
    }
    const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!body?.access_token) throw new ShopifyError("Shopify's token response had no access_token.");
    tokenCache.set(cacheKey, { token: body.access_token, expiresAt: now() + (body.expires_in ?? 86_399) * 1000 });
    return body.access_token;
  }

  async function graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    let refreshedToken = false;
    for (let attempt = 0; ; attempt++) {
      const token = await accessToken();
      let res: Response | null = null;
      let failure: unknown = null;
      try {
        res = await doFetch(`https://${config.domain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json", "X-Shopify-Access-Token": token },
          body: JSON.stringify({ query, variables }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        failure = e;
      }
      const retry = async (ms: number) => {
        if (attempt >= maxRetries) return false;
        await sleep(ms);
        return true;
      };
      const backoff = Math.min(8_000, 500 * 2 ** attempt);
      if (!res) {
        if (await retry(backoff)) continue;
        throw new ShopifyError(`Shopify didn't answer: ${failure instanceof Error ? failure.message : String(failure)}`);
      }
      if (res.status === 401 && config.mode === "client_credentials" && !refreshedToken) {
        refreshedToken = true;
        await accessToken(true);
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        const after = Number(res.headers.get("retry-after"));
        if (await retry(after > 0 ? after * 1000 : backoff)) continue;
        throw new ShopifyError(`Shopify is busy (HTTP ${res.status}); try again shortly.`, res.status);
      }
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const hint = res.status === 401 || res.status === 403 ? " Check the access token and the app's scopes." : res.status === 404 ? " Check SHOPIFY_STORE_DOMAIN." : "";
        throw new ShopifyError(`Shopify answered HTTP ${res.status}.${hint}${text && res.status !== 401 ? ` ${text.slice(0, 200)}` : ""}`, res.status);
      }
      const body = (await res.json().catch(() => null)) as { data?: T; errors?: GraphqlError[] | string; extensions?: { cost?: { requestedQueryCost?: number; throttleStatus?: ThrottleStatus } } } | null;
      if (!body) throw new ShopifyError("Shopify sent a response that isn't JSON.");
      const errors = typeof body.errors === "string" ? [{ message: body.errors }] : (body.errors ?? []);
      const throttled = errors.find((e) => e.extensions?.code === "THROTTLED");
      if (throttled) {
        const status = body.extensions?.cost?.throttleStatus;
        const need = body.extensions?.cost?.requestedQueryCost ?? throttled.extensions?.cost?.requestedQueryCost ?? 100;
        const wait = throttleWaitMs(need, status, throttled.extensions?.cost?.windowResetAt, now());
        if (await retry(wait)) continue;
        throw new ShopifyError("Shopify's API rate limit was reached; the next sync continues.", 429, "THROTTLED");
      }
      if (errors.length) {
        const first = errors[0]!;
        const code = first.extensions?.code ?? null;
        const hint = code === "ACCESS_DENIED" ? " The app is missing a scope (see SHOPIFY_SETUP.md)." : /not approved to access/i.test(first.message) ? " Request access to protected customer data in the Dev Dashboard (see SHOPIFY_SETUP.md)." : "";
        throw new ShopifyError(`Shopify: ${first.message}${hint}`, 200, code);
      }
      if (body.data === undefined) throw new ShopifyError("Shopify's response had no data.");
      return body.data;
    }
  }

  return { graphql, accessToken: () => accessToken() };
}

/** How long to wait before a throttled query can run: the missing points at the restore rate. */
export function throttleWaitMs(requested: number, status: ThrottleStatus | undefined, windowResetAt: string | undefined, now: number): number {
  if (windowResetAt) {
    const t = Date.parse(windowResetAt);
    if (Number.isFinite(t) && t > now) return Math.min(60_000, t - now + 250);
  }
  const rate = status?.restoreRate && status.restoreRate > 0 ? status.restoreRate : 50;
  const missing = Math.max(0, requested - (status?.currentlyAvailable ?? 0));
  return Math.min(60_000, Math.ceil((missing / rate) * 1000) + 250);
}

/** gid://shopify/Order/123 → 123 */
export function gidNumber(gid: string | null | undefined): number | null {
  const m = /\/(\d+)(?:\?.*)?$/.exec(gid ?? "");
  return m ? Number(m[1]) : null;
}
