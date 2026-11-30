import { describe, expect, it } from "vitest";
import { z } from "zod";
import { courierFetch, parseRetryAfter, readJson } from "./http";
import { CourierError } from "./types";

function sequence(...responses: (Response | Error)[]) {
  let i = 0;
  const calls: string[] = [];
  const fetchImpl = (async (url: RequestInfo | URL) => {
    calls.push(String(url));
    const next = responses[Math.min(i++, responses.length - 1)];
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fetchImpl, calls };
}
const waits: number[] = [];
const sleep = async (ms: number) => void waits.push(ms);

describe("courierFetch", () => {
  it("retries GETs on 5xx with exponential backoff, then succeeds", async () => {
    waits.length = 0;
    const { fetchImpl, calls } = sequence(new Response("", { status: 503 }), new Response("", { status: 502 }), new Response("ok"));
    const res = await courierFetch({ courier: "x", url: "https://api.test/a", fetch: fetchImpl, sleep, random: () => 1 });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([500, 1000]);
  });

  it("honours Retry-After on 429", async () => {
    waits.length = 0;
    const { fetchImpl } = sequence(new Response("", { status: 429, headers: { "retry-after": "3" } }), new Response("ok"));
    await courierFetch({ courier: "x", url: "https://api.test/a", fetch: fetchImpl, sleep });
    expect(waits).toEqual([3000]);
  });

  it("does not retry non-GET requests unless asked", async () => {
    const { fetchImpl, calls } = sequence(new Response("", { status: 500 }));
    const res = await courierFetch({ courier: "x", method: "PUT", url: "https://api.test/a", body: { a: 1 }, fetch: fetchImpl, sleep });
    expect(res.status).toBe(500);
    expect(calls).toHaveLength(1);
  });

  it("throws a retryable CourierError after repeated network failures, without the query string", async () => {
    const { fetchImpl, calls } = sequence(new TypeError("fetch failed"));
    const err = await courierFetch({ courier: "x", url: "https://api.test/a?token=SECRET", fetch: fetchImpl, sleep }).catch((e) => e);
    expect(err).toBeInstanceOf(CourierError);
    expect(err.options.retryable).toBe(true);
    expect(err.message).not.toContain("SECRET");
    expect(calls).toHaveLength(3);
  });
});

describe("readJson / parseRetryAfter", () => {
  it("validates bodies and turns HTTP errors into CourierErrors", async () => {
    const schema = z.object({ a: z.number() });
    expect(await readJson(new Response('{"a":1}'), schema, "x")).toEqual({ a: 1 });
    await expect(readJson(new Response('{"a":"no"}'), schema, "x")).rejects.toThrow(/unexpected response/);
    await expect(readJson(new Response('{"m":"bad"}', { status: 400 }), schema, "x", () => "bad")).rejects.toThrow("HTTP 400: bad");
  });

  it("parses seconds and HTTP dates", () => {
    expect(parseRetryAfter("2")).toBe(2000);
    expect(parseRetryAfter("Wed, 01 Jan 2026 00:00:10 GMT", Date.parse("2026-01-01T00:00:00Z"))).toBe(10_000);
    expect(parseRetryAfter(null)).toBeNull();
  });
});
