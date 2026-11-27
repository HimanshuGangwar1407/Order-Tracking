import type { NormalizedStatus } from "./types";

/**
 * A courier's status mapping. Each courier has its own `mapping.ts` exporting one of these.
 *
 * - `codes`: exact raw status codes (matched case-insensitively, trimmed).
 * - `patterns`: fallback regex rules against the free-text status/description, in order.
 */
export interface StatusMapping {
  courier: string;
  codes: Record<string, NormalizedStatus>;
  patterns?: { match: RegExp; status: NormalizedStatus }[];
}

export function defineMapping(mapping: StatusMapping): StatusMapping {
  const codes: Record<string, NormalizedStatus> = {};
  for (const [code, status] of Object.entries(mapping.codes)) {
    codes[normalizeKey(code)] = status;
  }
  return { ...mapping, codes };
}

function normalizeKey(value: string): string {
  return value.trim().toUpperCase();
}

/**
 * Map a raw courier status to the normalised model.
 * Returns `null` when nothing matches; the caller stores the event as "unmapped"
 * (status NULL) so it's visible but never changes the shipment's status.
 */
export function mapRawStatus(
  mapping: StatusMapping,
  event: { rawCode?: string | null; rawStatus: string; description?: string | null },
): NormalizedStatus | null {
  for (const key of [event.rawCode, event.rawStatus]) {
    if (!key) continue;
    const hit = mapping.codes[normalizeKey(key)];
    if (hit) return hit;
  }
  const text = [event.rawStatus, event.description].filter(Boolean).join(" ");
  for (const rule of mapping.patterns ?? []) {
    if (rule.match.test(text)) return rule.status;
  }
  return null;
}
