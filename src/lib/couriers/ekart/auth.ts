import { courierFetch, readJson } from "../http";
import { CourierError } from "../types";
import { describeEkartError, tokenResponseSchema } from "./types";

/**
 * Ekart access tokens: POST /integrations/v2/auth/token/{client_id} with { username, password }
 * returns a Bearer token valid for `expires_in` seconds (generally 24h, per the spec).
 *
 * Cached per (base URL, client ID, username) in this server instance and renewed REFRESH_MARGIN
 * before expiry. Concurrent callers share one in-flight login. Tokens are never logged.
 */
const REFRESH_MARGIN_MS = 10 * 60_000;

interface CachedToken {
  header: string;
  expiresAt: number;
}

const cache = new Map<string, CachedToken>();
const inflight = new Map<string, Promise<CachedToken>>();

export interface EkartAuthConfig {
  baseUrl: string;
  clientId: string;
  username: string;
  password: string;
  fetch?: typeof fetch;
  now?: () => number;
}

/** `Authorization` header value, e.g. "Bearer abc123". */
export async function getEkartAuthHeader(config: EkartAuthConfig): Promise<string> {
  const now = config.now ?? Date.now;
  const key = `${config.baseUrl}|${config.clientId}|${config.username}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt - REFRESH_MARGIN_MS > now()) return cached.header;

  let pending = inflight.get(key);
  if (!pending) {
    pending = login(config, now).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  const token = await pending;
  cache.set(key, token);
  return token.header;
}

/** Forget a token Ekart rejected (HTTP 401), so the next call logs in again. */
export function invalidateEkartToken(config: Pick<EkartAuthConfig, "baseUrl" | "clientId" | "username">): void {
  cache.delete(`${config.baseUrl}|${config.clientId}|${config.username}`);
}

/** Tests only. */
export function clearEkartTokenCache(): void {
  cache.clear();
  inflight.clear();
}

async function login(config: EkartAuthConfig, now: () => number): Promise<CachedToken> {
  const response = await courierFetch({
    courier: "ekart",
    method: "POST",
    url: `${config.baseUrl}/integrations/v2/auth/token/${encodeURIComponent(config.clientId)}`,
    body: { username: config.username, password: config.password },
    // Login is safe to repeat (the spec calls it a caching API returning the same token).
    retries: 2,
    fetch: config.fetch,
  });
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    throw new CourierError(
      "Ekart rejected the login: check EKART_CLIENT_ID, EKART_USERNAME and EKART_PASSWORD (use an API user from Settings → API Settings)",
      "ekart",
      { retryable: false, status: response.status },
    );
  }
  const body = await readJson(response, tokenResponseSchema, "ekart", describeEkartError);
  return { header: `${body.token_type} ${body.access_token}`, expiresAt: now() + body.expires_in * 1000 };
}
