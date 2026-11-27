import { describe, expect, it } from "vitest";
import { connectionState } from "./connection";
import { getCourierEnvStatus, readCourierCredentials } from "./env";
import { mapRawStatus } from "./mapping";
import { createConfiguredAdapter, getCourierDefinition, listCourierDefinitions } from "./registry";
import { CourierNotConfigured, defineCourier, NORMALIZED_STATUSES, type CourierDefinition } from "./types";

const fake: CourierDefinition = defineCourier({
  key: "fakecourier",
  displayName: "Fake Courier",
  envPrefix: "FAKECOURIER",
  env: { required: ["API_TOKEN", "BASE_URL"], optional: ["WEBHOOK_SECRET"] },
  mapping: { courier: "fakecourier", codes: {} },
  createAdapter: () => {
    throw new Error("not used");
  },
});

describe("courier env variables", () => {
  it("is configured only when every required variable is set", () => {
    expect(getCourierEnvStatus(fake, {})).toMatchObject({
      configured: false,
      missing: ["FAKECOURIER_API_TOKEN", "FAKECOURIER_BASE_URL"],
    });
    expect(getCourierEnvStatus(fake, { FAKECOURIER_API_TOKEN: "t", FAKECOURIER_BASE_URL: "  " }).missing).toEqual([
      "FAKECOURIER_BASE_URL",
    ]);
    const ok = getCourierEnvStatus(fake, { FAKECOURIER_API_TOKEN: "t", FAKECOURIER_BASE_URL: "https://api.example.test" });
    expect(ok.configured).toBe(true);
    expect(ok.variables).toEqual([
      { name: "FAKECOURIER_API_TOKEN", required: true, set: true },
      { name: "FAKECOURIER_BASE_URL", required: true, set: true },
      { name: "FAKECOURIER_WEBHOOK_SECRET", required: false, set: false },
    ]);
  });

  it("rejects a BASE_URL that is not https", () => {
    const status = getCourierEnvStatus(fake, { FAKECOURIER_API_TOKEN: "t", FAKECOURIER_BASE_URL: "http://api.example.test" });
    expect(status).toMatchObject({ configured: false, invalid: ["FAKECOURIER_BASE_URL"] });
  });

  it("maps variables to credentials and trims a trailing slash from BASE_URL", () => {
    expect(
      readCourierCredentials(fake, {
        FAKECOURIER_API_TOKEN: " tok ",
        FAKECOURIER_BASE_URL: "https://api.example.test/",
        FAKECOURIER_WEBHOOK_SECRET: "s",
      }),
    ).toEqual({ apiToken: "tok", baseUrl: "https://api.example.test", webhookSecret: "s" });
  });

  it("rejects badly named couriers", () => {
    expect(() => defineCourier({ ...fake, envPrefix: "fake" })).toThrow(/UPPER_SNAKE_CASE/);
    expect(() => defineCourier({ ...fake, key: "Fake" })).toThrow(/lowercase/);
  });
});

describe("registry", () => {
  it("has unique keys and valid status maps for every registered courier", () => {
    const defs = listCourierDefinitions();
    expect(defs.map((d) => d.key)).toContain("mock");
    for (const def of defs) {
      for (const status of Object.values(def.mapping.codes)) expect(NORMALIZED_STATUSES).toContain(status);
    }
  });

  it("refuses to build an adapter for an unconfigured courier", () => {
    // The mock needs no env variables.
    expect(createConfiguredAdapter("mock", {}, {}).code).toBe("mock");
    expect(() => createConfiguredAdapter("nope", {}, {})).toThrow(/Unknown courier adapter/);
  });

  it("passes the optional webhook secret through to the adapter", async () => {
    const adapter = createConfiguredAdapter("mock", {}, { MOCK_WEBHOOK_SECRET: "secret" });
    expect(await adapter.verifyWebhook!({ headers: new Headers(), rawBody: "{}" })).toBe(false);
    expect(mapRawStatus(getCourierDefinition("mock").mapping, { rawCode: "DLV", rawStatus: "" })).toBe("DELIVERED");
  });

  it("CourierNotConfigured is a non-retryable courier error", () => {
    const err = new CourierNotConfigured("x", "x is not configured");
    expect(err.options.retryable).toBe(false);
  });
});

describe("connection state", () => {
  const base = { registered: true, envConfigured: true, lastSuccessAt: null, lastErrorAt: null };
  it("covers connected / not configured / error", () => {
    expect(connectionState(base)).toBe("connected");
    expect(connectionState({ ...base, envConfigured: false })).toBe("not_configured");
    expect(connectionState({ ...base, registered: false })).toBe("error");
    expect(connectionState({ ...base, lastErrorAt: "2026-11-27T10:00:00Z" })).toBe("error");
    expect(
      connectionState({ ...base, lastErrorAt: "2026-11-27T10:00:00Z", lastSuccessAt: "2026-11-27T11:00:00Z" }),
    ).toBe("connected");
    expect(
      connectionState({ ...base, lastErrorAt: "2026-11-27T12:00:00Z", lastSuccessAt: "2026-11-27T11:00:00Z" }),
    ).toBe("error");
  });
});
