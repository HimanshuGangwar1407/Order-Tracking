import type { z } from "zod";
import { CourierError } from "./types";

/**
 * The one way courier adapters make HTTP calls: per-attempt timeout, retries with exponential
 * backoff + jitter on network errors / 5xx / 429 (honouring Retry-After), and errors that never
 * include request headers or bodies (which may carry credentials).
 *
 * Retries are on by default only for GET/HEAD. Pass `retries` explicitly for other methods, and
 * never for non-idempotent calls like "create shipment".
 */
export interface HttpOptions {
  courier: string;
  method?: "GET" | "POST" | "PUT" | "DELETE" | "HEAD";
  url: string;
  headers?: Record<string, string>;
  /** Serialised as JSON when an object. */
  body?: unknown;
  timeoutMs?: number;
  /** Extra attempts after the first. Default: 2 for GET/HEAD, 0 otherwise. */
  retries?: number;
  /** Injected in tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8_000;
/** Never wait longer than this for Retry-After inside a serverless request. */
const MAX_RETRY_AFTER_MS = 20_000;

export async function courierFetch(options: HttpOptions): Promise<Response> {
  const method = options.method ?? "GET";
  const retries = options.retries ?? (method === "GET" || method === "HEAD" ? 2 : 0);
  const doFetch = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = options.random ?? Math.random;
  const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
  let body: string | undefined;
  if (options.body !== undefined) {
    body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
    headers["Content-Type"] ??= "application/json";
  }
  const where = `${method} ${redactUrl(options.url)}`;

  for (let attempt = 0; ; attempt++) {
    let response: Response | undefined;
    let failure: unknown;
    try {
      response = await doFetch(options.url, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch (error) {
      failure = error;
    }

    const retryable = failure !== undefined || (response !== undefined && (response.status === 429 || response.status >= 500));
    if (!retryable) return response!;

    if (attempt >= retries) {
      if (response) return response; // let the caller turn the final 429/5xx into a CourierError with the body
      const reason = failure instanceof Error && failure.name === "TimeoutError" ? "timed out" : "network error";
      throw new CourierError(`${options.courier}: ${where} ${reason}`, options.courier, { retryable: true, cause: failure });
    }

    const backoff = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);
    const jittered = backoff / 2 + random() * (backoff / 2);
    const retryAfter = response ? parseRetryAfter(response.headers.get("retry-after")) : null;
    await response?.body?.cancel().catch(() => undefined);
    await sleep(retryAfter !== null ? Math.min(retryAfter, MAX_RETRY_AFTER_MS) : jittered);
  }
}

/** Parse a JSON response with a zod schema; non-2xx and invalid bodies become CourierErrors. */
export async function readJson<T extends z.ZodType>(
  response: Response,
  schema: T,
  courier: string,
  describeError: (body: unknown) => string | null = () => null,
): Promise<z.infer<T>> {
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    const detail = describeError(body) ?? (text ? text.slice(0, 200) : response.statusText);
    throw new CourierError(`${courier}: HTTP ${response.status}: ${detail}`, courier, {
      retryable: response.status === 429 || response.status >= 500,
      status: response.status,
    });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new CourierError(`${courier}: unexpected response (${issues.join("; ")})`, courier, { retryable: false });
  }
  return parsed.data;
}

export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/** Strip the query string from URLs in error messages (it may hold tokens on some APIs). */
function redactUrl(url: string): string {
  const q = url.indexOf("?");
  return q === -1 ? url : `${url.slice(0, q)}?…`;
}
