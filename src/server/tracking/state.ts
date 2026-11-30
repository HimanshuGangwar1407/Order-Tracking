import { FINAL_STATUSES, type NormalizedStatus } from "@/lib/couriers/types";

/** Minimal event shape needed to derive a shipment's current state. */
export interface StateEvent {
  status: NormalizedStatus | null;
  occurred_at: string;
  location: string | null;
}

export interface ShipmentState {
  current_status: NormalizedStatus;
  current_status_at: string;
  last_location: string | null;
  last_event_at: string | null;
  delivered_at: string | null;
  attempt_count: number;
  is_delayed: boolean;
}

/** Tie-break for events with identical timestamps: later lifecycle stage wins. */
const STAGE: Record<NormalizedStatus, number> = {
  CREATED: 0,
  PICKUP_SCHEDULED: 1,
  PICKED_UP: 2,
  IN_TRANSIT: 3,
  AT_HUB: 4,
  DELAYED: 5,
  ON_HOLD: 5,
  OUT_FOR_DELIVERY: 6,
  DELIVERY_FAILED: 7,
  DAMAGED: 8,
  LOST: 8,
  RTO_INITIATED: 9,
  DELIVERED: 10,
  RTO_DELIVERED: 11,
  CANCELLED: 12,
};

const DAY = 86_400_000;

/**
 * Derive the shipment's state from its full event history.
 *
 * Rules:
 * - Events are ordered by `occurred_at` (couriers often send them out of order).
 * - Unmapped events (status null) never change the status but do update last location/time.
 * - Once a final status (DELIVERED, RTO_DELIVERED, CANCELLED) is reached, later non-final
 *   events are ignored (e.g. a stray "in transit" scan after delivery).
 * - LOST/DAMAGED are not final: a later scan means the parcel was found and moving again.
 * - Delayed = courier reported DELAYED as current status, or the EDD has passed without delivery,
 *   or delivery happened after the EDD.
 */
export function deriveShipmentState(
  events: StateEvent[],
  fallback: { status: NormalizedStatus; statusAt: string; edd: string | null },
  now: Date = new Date(),
): ShipmentState {
  const sorted = [...events].sort((a, b) => {
    const dt = Date.parse(a.occurred_at) - Date.parse(b.occurred_at);
    if (dt !== 0) return dt;
    return (a.status ? STAGE[a.status] : -1) - (b.status ? STAGE[b.status] : -1);
  });

  let status = fallback.status;
  let statusAt = fallback.statusAt;
  let lastLocation: string | null = null;
  let lastEventAt: string | null = null;
  let deliveredAt: string | null = null;
  let attempts = 0;
  let reachedFinal = false;

  for (const e of sorted) {
    lastEventAt = e.occurred_at;
    if (e.location) lastLocation = e.location;
    if (!e.status) continue;
    if (e.status === "DELIVERY_FAILED") attempts++;
    if (reachedFinal && !FINAL_STATUSES.has(e.status)) continue;
    status = e.status;
    statusAt = e.occurred_at;
    if (e.status === "DELIVERED") deliveredAt = e.occurred_at;
    if (FINAL_STATUSES.has(e.status)) reachedFinal = true;
  }

  return {
    current_status: status,
    current_status_at: statusAt,
    last_location: lastLocation,
    last_event_at: lastEventAt,
    delivered_at: status === "DELIVERED" ? deliveredAt : null,
    attempt_count: attempts,
    is_delayed: isDelayed(status, deliveredAt, fallback.edd, now),
  };
}

export function isDelayed(
  status: NormalizedStatus,
  deliveredAt: string | null,
  edd: string | null,
  now: Date,
): boolean {
  if (status === "DELAYED") return true;
  if (status === "CANCELLED" || status === "RTO_DELIVERED") return false;
  if (!edd) return false;
  const eddEnd = Date.parse(`${edd}T23:59:59.999Z`);
  if (status === "DELIVERED") return deliveredAt ? Date.parse(deliveredAt) > eddEnd : false;
  return now.getTime() > eddEnd;
}

/** Whole days between dispatch and delivery (or now, if not delivered). */
export function daysInTransit(dispatchedAt: string | null, deliveredAt: string | null, now: Date = new Date()): number | null {
  if (!dispatchedAt) return null;
  const end = deliveredAt ? Date.parse(deliveredAt) : now.getTime();
  return Math.max(0, Math.floor((end - Date.parse(dispatchedAt)) / DAY));
}

/**
 * When to poll this shipment next. `baseMinutes` is the polling interval from Settings (default
 * 60). Faster near delivery (half, at least 15 min), slower before pickup (double) and when stale
 * (6h after 3 quiet days, daily after a week), never for final statuses.
 */
export function nextPollAt(status: NormalizedStatus, lastEventAt: string | null, now: Date = new Date(), baseMinutes = 60): string | null {
  if (FINAL_STATUSES.has(status)) return null;
  const base = Math.max(15, baseMinutes);
  const minutes = (() => {
    if (status === "OUT_FOR_DELIVERY" || status === "DELIVERY_FAILED") return Math.max(15, Math.round(base / 2));
    if (status === "CREATED" || status === "PICKUP_SCHEDULED") return base * 2;
    const staleHours = lastEventAt ? (now.getTime() - Date.parse(lastEventAt)) / 3_600_000 : 0;
    if (staleHours > 7 * 24) return Math.max(24 * 60, base);
    if (staleHours > 72) return Math.max(6 * 60, base);
    return base;
  })();
  return new Date(now.getTime() + minutes * 60_000).toISOString();
}

/**
 * After a failed tracking call: retry with exponential backoff (15 min, 30, 60 … capped at 24h)
 * plus up to 10% jitter so failing shipments don't all retry in the same run.
 */
export function pollRetryAt(errorCount: number, now: Date = new Date(), random: () => number = Math.random): string {
  const minutes = Math.min(24 * 60, 15 * 2 ** Math.max(0, errorCount - 1));
  const jitter = minutes * 0.1 * random();
  return new Date(now.getTime() + (minutes + jitter) * 60_000).toISOString();
}
