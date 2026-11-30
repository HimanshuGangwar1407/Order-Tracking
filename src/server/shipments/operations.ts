// Not marked server-only so scripts/tests can reuse it; callers pass the clients.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import { FINAL_STATUSES, type NormalizedStatus } from "@/lib/couriers/types";
import { eventDedupeHash } from "@/server/tracking/normalize";
import { DemoShipmentError, refreshShipmentTracking } from "@/server/tracking/ingest";

type Db = SupabaseClient<Database>;

export interface BulkOutcome {
  ok: number;
  failed: { id: string; awb: string | null; message: string }[];
  skipped: { id: string; awb: string | null; message: string }[];
}

/** Refresh tracking for several shipments (system client), a few at a time, within a time budget. */
export async function refreshMany(system: Db, ids: string[], budgetMs = 40_000): Promise<BulkOutcome> {
  const started = Date.now();
  const out: BulkOutcome = { ok: 0, failed: [], skipped: [] };
  const { data } = await system.from("shipments").select("id, awb, is_demo, current_status").in("id", ids.slice(0, 200));
  const queue = [...(data ?? [])];
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      if (Date.now() - started > budgetMs) {
        out.skipped.push({ id: s.id, awb: s.awb, message: "time limit reached: will be refreshed by the next scheduled poll" });
        continue;
      }
      if (s.is_demo) {
        out.skipped.push({ id: s.id, awb: s.awb, message: "demo shipment" });
        continue;
      }
      if (!s.awb) {
        out.skipped.push({ id: s.id, awb: s.awb, message: "no AWB yet" });
        continue;
      }
      try {
        await refreshShipmentTracking(system, s.id);
        out.ok++;
      } catch (e) {
        if (e instanceof DemoShipmentError) out.skipped.push({ id: s.id, awb: s.awb, message: "demo shipment" });
        else out.failed.push({ id: s.id, awb: s.awb, message: e instanceof Error ? e.message : String(e) });
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return out;
}

export interface CancelOptions {
  /** Mark cancelled in the app even when the courier's API can't cancel (user confirmed). */
  localOnly?: boolean;
  reason?: string;
}

/**
 * Cancel shipments: through the courier's API where the adapter supports it (and the shipment
 * was booked with the courier), otherwise only in the app when `localOnly` is set.
 */
export async function cancelShipments(system: Db, ids: string[], userName: string, opts: CancelOptions = {}): Promise<BulkOutcome> {
  const out: BulkOutcome = { ok: 0, failed: [], skipped: [] };
  const { data } = await system
    .from("shipments")
    .select("id, awb, is_demo, current_status, courier:couriers(code, adapter_key, settings, is_enabled)")
    .in("id", ids.slice(0, 200));
  for (const s of data ?? []) {
    if (FINAL_STATUSES.has(s.current_status as NormalizedStatus) || ["LOST", "RTO_INITIATED"].includes(s.current_status)) {
      out.skipped.push({ id: s.id, awb: s.awb, message: `can't cancel: status is ${s.current_status.toLowerCase().replace(/_/g, " ")}` });
      continue;
    }
    let viaCourier = false;
    if (!s.is_demo && s.awb && s.courier && findCourierDefinition(s.courier.adapter_key)) {
      try {
        const adapter = createConfiguredAdapter(s.courier.adapter_key, (s.courier.settings ?? {}) as Record<string, unknown>);
        if (adapter.capabilities.cancel) {
          await adapter.cancelShipment(s.awb);
          viaCourier = true;
        }
      } catch (e) {
        out.failed.push({ id: s.id, awb: s.awb, message: `courier refused the cancellation: ${e instanceof Error ? e.message : String(e)}` });
        continue;
      }
    }
    if (!viaCourier && !opts.localOnly && !s.is_demo) {
      out.skipped.push({ id: s.id, awb: s.awb, message: "this courier can't cancel through its API: cancel it in the courier's panel, then mark it cancelled here" });
      continue;
    }
    await markCancelled(system, s.id, viaCourier ? `Cancelled with the courier by ${userName}` : `Marked cancelled in the app by ${userName}`, opts.reason);
    out.ok++;
  }
  return out;
}

export async function markCancelled(system: Db, shipmentId: string, text: string, reason?: string) {
  const now = new Date().toISOString();
  const rawStatus = "Cancelled";
  await system.from("tracking_events").upsert(
    {
      shipment_id: shipmentId,
      status: "CANCELLED",
      raw_status: rawStatus,
      raw_code: null,
      description: reason ? `${text}: ${reason}` : text,
      location: null,
      occurred_at: now,
      source: "MANUAL",
      dedupe_hash: eventDedupeHash({ occurredAt: now, rawStatus, rawCode: null, location: null }),
    },
    { onConflict: "shipment_id,dedupe_hash", ignoreDuplicates: true },
  );
  await system
    .from("shipments")
    .update({ current_status: "CANCELLED", current_status_at: now, cancelled_at: now, next_poll_at: null, last_event_at: now })
    .eq("id", shipmentId);
}
