import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { getCourierEnvStatus } from "@/lib/couriers/env";
import { findCourierDefinition } from "@/lib/couriers/registry";
import { refreshShipmentTracking, type IngestOutcome } from "./ingest";

/**
 * Scheduled tracking poll (called by pg_cron → pg_net → /api/cron/poll-tracking).
 *
 * Picks due shipments (oldest `next_poll_at` first; never-polled first), skips couriers that are
 * disabled or not configured, runs each courier with its own concurrency cap, and stops taking
 * new work once the time budget is spent. Idempotent: events are deduplicated on ingest, and a
 * shipment that wasn't reached simply stays due for the next run. Failures back off per shipment
 * (`pollRetryAt` in refreshShipmentTracking).
 */
type Db = SupabaseClient<Database>;

export interface DueShipment {
  id: string;
  adapterKey: string;
  courierCode: string;
}

export interface PollSummary {
  due: number;
  processed: number;
  ok: number;
  failed: number;
  skippedNotConfigured: number;
  stoppedForTime: boolean;
  byCourier: Record<string, { ok: number; failed: number; skipped: number }>;
  errors: { shipmentId: string; message: string }[];
}

export interface PollOptions {
  now?: Date;
  /** Stop starting new tracking calls after this many ms (serverless limit). */
  budgetMs?: number;
  /** Max shipments picked per run. */
  limit?: number;
}

const DEFAULT_BUDGET_MS = 25_000;
const DEFAULT_LIMIT = 100;
const DEFAULT_CONCURRENCY = 2;
const FINAL = "(DELIVERED,RTO_DELIVERED,CANCELLED)";

export async function pollDueShipments(db: Db, options: PollOptions = {}): Promise<PollSummary> {
  const now = options.now ?? new Date();
  const { data, error } = await db
    .from("shipments")
    .select("id, courier:couriers!inner(code, adapter_key, is_enabled)")
    .not("awb", "is", null)
    .eq("is_demo", false) // demo AWBs are made up: never ask a real courier about them
    .not("current_status", "in", FINAL)
    .or(`next_poll_at.is.null,next_poll_at.lte.${now.toISOString()}`)
    .eq("courier.is_enabled", true)
    .order("next_poll_at", { ascending: true, nullsFirst: true })
    .limit(options.limit ?? DEFAULT_LIMIT);
  if (error) throw new Error(`Loading due shipments failed: ${error.message}`);

  const due: DueShipment[] = (data ?? []).map((s) => ({ id: s.id, adapterKey: s.courier.adapter_key, courierCode: s.courier.code }));
  return runPoll(due, {
    refresh: (id) => refreshShipmentTracking(db, id, now),
    budgetMs: options.budgetMs ?? DEFAULT_BUDGET_MS,
  });
}

export interface RunPollDeps {
  refresh: (shipmentId: string) => Promise<IngestOutcome>;
  budgetMs: number;
  clock?: () => number;
  /** Is the adapter usable (registered + env configured)? Defaults to the real registry/env. */
  isConfigured?: (adapterKey: string) => boolean;
  concurrencyFor?: (adapterKey: string) => number;
}

/** The scheduling part, separated from the database so it can be unit-tested. */
export async function runPoll(due: DueShipment[], deps: RunPollDeps): Promise<PollSummary> {
  const clock = deps.clock ?? Date.now;
  const started = clock();
  const isConfigured =
    deps.isConfigured ??
    ((key: string) => {
      const def = findCourierDefinition(key);
      return !!def && getCourierEnvStatus(def).configured;
    });
  const concurrencyFor = deps.concurrencyFor ?? ((key: string) => findCourierDefinition(key)?.polling?.concurrency ?? DEFAULT_CONCURRENCY);

  const summary: PollSummary = {
    due: due.length,
    processed: 0,
    ok: 0,
    failed: 0,
    skippedNotConfigured: 0,
    stoppedForTime: false,
    byCourier: {},
    errors: [],
  };

  const groups = new Map<string, DueShipment[]>();
  for (const s of due) {
    const stats = (summary.byCourier[s.courierCode] ??= { ok: 0, failed: 0, skipped: 0 });
    if (!isConfigured(s.adapterKey)) {
      stats.skipped++;
      summary.skippedNotConfigured++;
      continue;
    }
    const list = groups.get(s.adapterKey) ?? [];
    list.push(s);
    groups.set(s.adapterKey, list);
  }

  const outOfTime = () => {
    if (clock() - started >= deps.budgetMs) summary.stoppedForTime = true;
    return summary.stoppedForTime;
  };

  await Promise.all(
    [...groups].map(async ([adapterKey, queue]) => {
      const workers = Math.max(1, Math.min(concurrencyFor(adapterKey), queue.length));
      await Promise.all(
        Array.from({ length: workers }, async () => {
          for (let next = queue.shift(); next; next = queue.shift()) {
            if (outOfTime()) return;
            const stats = summary.byCourier[next.courierCode];
            summary.processed++;
            try {
              await deps.refresh(next.id);
              summary.ok++;
              stats.ok++;
            } catch (error) {
              summary.failed++;
              stats.failed++;
              if (summary.errors.length < 20) {
                summary.errors.push({ shipmentId: next.id, message: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
              }
            }
          }
        }),
      );
    }),
  );
  return summary;
}
