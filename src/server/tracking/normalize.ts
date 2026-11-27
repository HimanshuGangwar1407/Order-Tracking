import { createHash } from "node:crypto";
import { mapRawStatus, type StatusMapping } from "@/lib/couriers/mapping";
import type { CourierTrackingEvent, NormalizedStatus } from "@/lib/couriers/types";

export type EventSource = "WEBHOOK" | "POLL" | "MANUAL" | "IMPORT" | "SEED";

/** A tracking event ready to insert into `tracking_events` (minus shipment_id). */
export interface NormalizedEvent {
  status: NormalizedStatus | null;
  raw_status: string;
  raw_code: string | null;
  description: string | null;
  location: string | null;
  lat: number | null;
  lng: number | null;
  occurred_at: string;
  source: EventSource;
  raw_payload: unknown;
  dedupe_hash: string;
}

/**
 * Stable identity for an event: the same scan reported by webhook and by polling must dedupe.
 * Uses the courier-reported fields only (not source or payload formatting).
 */
export function eventDedupeHash(e: CourierTrackingEvent): string {
  const occurred = new Date(e.occurredAt).toISOString();
  const parts = [occurred, e.rawCode ?? "", e.rawStatus.trim().toLowerCase(), (e.location ?? "").trim().toLowerCase()];
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 40);
}

export function normalizeEvents(
  mapping: StatusMapping,
  events: CourierTrackingEvent[],
  source: EventSource,
): NormalizedEvent[] {
  const seen = new Set<string>();
  const out: NormalizedEvent[] = [];
  for (const e of events) {
    const occurred = Date.parse(e.occurredAt);
    if (Number.isNaN(occurred)) continue; // unusable without a timestamp
    const dedupe_hash = eventDedupeHash(e);
    if (seen.has(dedupe_hash)) continue;
    seen.add(dedupe_hash);
    out.push({
      status: mapRawStatus(mapping, e),
      raw_status: e.rawStatus,
      raw_code: e.rawCode ?? null,
      description: e.description ?? null,
      location: e.location ?? null,
      lat: e.lat ?? null,
      lng: e.lng ?? null,
      occurred_at: new Date(occurred).toISOString(),
      source,
      raw_payload: e.raw ?? e,
      dedupe_hash,
    });
  }
  return out;
}
