import { getCourierEnvStatus, readCourierCredentials } from "./env";
import type { StatusMapping } from "./mapping";
import * as registered from "./registered";
import { CourierNotConfigured, type AdapterConfig, type CarrierAdapter, type CourierDefinition } from "./types";

/**
 * Registry of courier implementations, keyed by `couriers.adapter_key`.
 * The list itself lives in `registered.ts` (one line per courier).
 */
const DEFINITIONS = buildIndex(Object.values(registered));

function buildIndex(definitions: CourierDefinition[]): Map<string, CourierDefinition> {
  const index = new Map<string, CourierDefinition>();
  const prefixes = new Set<string>();
  for (const def of definitions) {
    if (index.has(def.key)) throw new Error(`Courier "${def.key}" is registered twice`);
    if (prefixes.has(def.envPrefix)) throw new Error(`Courier env prefix "${def.envPrefix}" is used twice`);
    index.set(def.key, def);
    prefixes.add(def.envPrefix);
  }
  return index;
}

export function listCourierDefinitions(): CourierDefinition[] {
  return [...DEFINITIONS.values()];
}

export function listAdapterKeys(): string[] {
  return [...DEFINITIONS.keys()];
}

export function hasAdapter(key: string): boolean {
  return DEFINITIONS.has(key);
}

export function findCourierDefinition(key: string): CourierDefinition | undefined {
  return DEFINITIONS.get(key);
}

export function getCourierDefinition(key: string): CourierDefinition {
  const def = DEFINITIONS.get(key);
  if (!def) throw new Error(`Unknown courier adapter "${key}"`);
  return def;
}

export function getMapping(adapterKey: string): StatusMapping {
  return getCourierDefinition(adapterKey).mapping;
}

/** Low-level: build an adapter with explicit config (tests). App code uses `createConfiguredAdapter`. */
export function createAdapter(adapterKey: string, config: AdapterConfig): CarrierAdapter {
  return getCourierDefinition(adapterKey).createAdapter(config);
}

/**
 * Build an adapter with credentials from env variables. Throws `CourierNotConfigured` when the
 * courier's required variables are missing, so an unconfigured courier is never called.
 */
export function createConfiguredAdapter(
  adapterKey: string,
  settings: Record<string, unknown> = {},
  env: Record<string, string | undefined> = process.env,
): CarrierAdapter {
  const def = getCourierDefinition(adapterKey);
  const status = getCourierEnvStatus(def, env);
  if (!status.configured) {
    const problems = [
      status.missing.length ? `missing ${status.missing.join(", ")}` : "",
      status.invalid.length ? `invalid ${status.invalid.join(", ")}` : "",
    ].filter(Boolean);
    throw new CourierNotConfigured(def.key, `${def.displayName} is not configured: ${problems.join("; ")}`);
  }
  return def.createAdapter({ credentials: readCourierCredentials(def, env), settings });
}
