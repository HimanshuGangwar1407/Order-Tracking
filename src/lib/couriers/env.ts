import type { CourierCredentials, CourierDefinition, CourierEnvKey } from "./types";

/**
 * Reads a courier's credentials from environment variables named `<PREFIX>_<KEY>`.
 * A courier is usable only when all of its required variables are set (and valid).
 *
 * Server-side only in practice: values must never be passed to Client Components. Not marked
 * `server-only` so scripts and tests can use it; `getCourierEnvStatus` returns names, not values.
 */

type Env = Record<string, string | undefined>;

const FIELD: Record<CourierEnvKey, keyof CourierCredentials> = {
  API_TOKEN: "apiToken",
  BASE_URL: "baseUrl",
  WEBHOOK_SECRET: "webhookSecret",
  CLIENT_ID: "clientId",
  USERNAME: "username",
  PASSWORD: "password",
};

export function courierEnvVarName(definition: Pick<CourierDefinition, "envPrefix">, key: CourierEnvKey): string {
  return `${definition.envPrefix}_${key}`;
}

export interface CourierEnvStatus {
  /** All required variables are present and valid. */
  configured: boolean;
  /** Required variable names that are not set (or blank). */
  missing: string[];
  /** Variable names that are set but invalid (e.g. a BASE_URL that isn't an https URL). */
  invalid: string[];
  /** Every variable this courier reads, with whether it's set. Names only, never values. */
  variables: { name: string; required: boolean; set: boolean }[];
}

export function getCourierEnvStatus(definition: CourierDefinition, env: Env = process.env): CourierEnvStatus {
  const alternatives = definition.env.oneOf ?? [];
  const keys = [
    ...definition.env.required.map((key) => ({ key, required: true })),
    ...[...new Set(alternatives.flat())].map((key) => ({ key, required: false })),
    ...(definition.env.optional ?? []).map((key) => ({ key, required: false })),
  ];
  const variables: CourierEnvStatus["variables"] = [];
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const { key, required } of keys) {
    const name = courierEnvVarName(definition, key);
    const value = clean(env[name]);
    variables.push({ name, required, set: value !== undefined });
    if (value === undefined) {
      if (required) missing.push(name);
    } else if (!isValid(key, value)) {
      invalid.push(name);
    }
  }
  if (alternatives.length && !alternatives.some((set) => set.every((key) => clean(env[courierEnvVarName(definition, key)]) !== undefined))) {
    missing.push(alternatives.map((set) => set.map((key) => courierEnvVarName(definition, key)).join(" + ")).join(" or "));
  }
  return { configured: missing.length === 0 && invalid.length === 0, missing, invalid, variables };
}

/** Credentials for the adapter. Only call after `getCourierEnvStatus(...).configured`. */
export function readCourierCredentials(definition: CourierDefinition, env: Env = process.env): CourierCredentials {
  const credentials: CourierCredentials = {};
  for (const key of [...definition.env.required, ...(definition.env.oneOf ?? []).flat(), ...(definition.env.optional ?? [])]) {
    const value = clean(env[courierEnvVarName(definition, key)]);
    if (value !== undefined) credentials[FIELD[key]] = key === "BASE_URL" ? value.replace(/\/+$/, "") : value;
  }
  return credentials;
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function isValid(key: CourierEnvKey, value: string): boolean {
  if (key !== "BASE_URL") return true;
  try {
    const url = new URL(value);
    // Plain http only for local test servers.
    return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
  } catch {
    return false;
  }
}
