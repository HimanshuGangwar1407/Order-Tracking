import { describe, expect, it } from "vitest";
import { getProviders, renderTemplate } from "@/server/notify/providers";
import { nextRunAt, scheduledRange } from "./schedules";

describe("report schedules", () => {
  it("runs at 08:00 India time the next day or week", () => {
    const now = new Date("2026-11-30T10:00:00Z"); // 15:30 IST
    expect(nextRunAt("DAILY", now)).toBe("2026-12-01T02:30:00.000Z");
    expect(nextRunAt("WEEKLY", now)).toBe("2026-12-07T02:30:00.000Z");
  });

  it("covers yesterday (daily) or the last 7 days (weekly)", () => {
    const now = new Date("2026-11-30T03:00:00Z");
    expect(scheduledRange("DAILY", now)).toEqual({ from: "2026-11-29", to: "2026-11-29" });
    expect(scheduledRange("WEEKLY", now)).toEqual({ from: "2026-11-23", to: "2026-11-29" });
  });
});

describe("notification providers", () => {
  it("only sends email when Resend is configured, with attachments in base64", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fakeFetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ id: "re_123" }), { status: 200 });
    }) as typeof fetch;
    const off = getProviders({} as NodeJS.ProcessEnv, fakeFetch);
    expect(off.EMAIL.configured).toBe(false);
    expect(await off.EMAIL.send({ to: "a@b.c", text: "x" })).toMatchObject({ ok: false });
    expect(off.SMS.configured).toBe(false);
    expect(off.WHATSAPP.configured).toBe(false);

    const on = getProviders({ RESEND_API_KEY: "re_key", EMAIL_FROM: "Ops <ops@example.com>" } as unknown as NodeJS.ProcessEnv, fakeFetch);
    const r = await on.EMAIL.send({ to: "a@b.c", subject: "Hi", text: "Body", attachments: [{ filename: "r.csv", content: "a,b" }] });
    expect(r).toEqual({ ok: true, id: "re_123" });
    expect(calls[0]!.url).toBe("https://api.resend.com/emails");
    expect(calls[0]!.body).toMatchObject({ from: "Ops <ops@example.com>", to: ["a@b.c"], subject: "Hi", attachments: [{ filename: "r.csv", content: Buffer.from("a,b").toString("base64") }] });
  });

  it("fills placeholders", () => {
    expect(renderTemplate("Hi {{customer_name}}, AWB {{ awb }}{{unknown}}.", { customer_name: "Ravi", awb: "123" })).toBe("Hi Ravi, AWB 123.");
  });
});
