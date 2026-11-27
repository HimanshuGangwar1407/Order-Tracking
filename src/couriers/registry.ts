import type { AdapterConfig, AdapterFactory, CarrierAdapter } from "./types";
import type { StatusMapping } from "./mapping";
import { createMockAdapter } from "./mock/adapter";
import { mockMapping } from "./mock/mapping";

/**
 * Registry of courier implementations, keyed by `couriers.adapter_key`.
 * Adding a courier = new folder with adapter.ts + mapping.ts, plus one entry here.
 * (Explicit imports keep the serverless bundle deterministic: no filesystem discovery.)
 */
interface RegistryEntry {
  factory: AdapterFactory;
  mapping: StatusMapping;
}

const REGISTRY: Record<string, RegistryEntry> = {
  mock: { factory: (config) => createMockAdapter(config), mapping: mockMapping },
};

export function listAdapterKeys(): string[] {
  return Object.keys(REGISTRY);
}

export function hasAdapter(key: string): boolean {
  return key in REGISTRY;
}

export function getMapping(adapterKey: string): StatusMapping {
  const entry = REGISTRY[adapterKey];
  if (!entry) throw new Error(`Unknown courier adapter "${adapterKey}"`);
  return entry.mapping;
}

export function createAdapter(adapterKey: string, config: AdapterConfig): CarrierAdapter {
  const entry = REGISTRY[adapterKey];
  if (!entry) throw new Error(`Unknown courier adapter "${adapterKey}"`);
  return entry.factory(config);
}
