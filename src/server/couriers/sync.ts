// Not marked server-only so scripts can reuse it; callers pass the (system) client.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { syncShipwayOrders } from "@/server/imports/shipway-orders";
import { refreshMany } from "@/server/shipments/operations";

type Db = SupabaseClient<Database>;
type Kind = "POLL" | "WEBHOOK" | "TEST" | "MANUAL" | "IMPORT";

/** One row in sync_runs (shown as "recent syncs / errors" on the Couriers page). */
export async function recordSyncRun(db: Db, courierId: string, kind: Kind, r: { ok: boolean; processed?: number; failed?: number; error?: string | null; startedAt?: Date }) {
  await db.from("sync_runs").insert({
    courier_id: courierId,
    kind,
    started_at: (r.startedAt ?? new Date()).toISOString(),
    finished_at: new Date().toISOString(),
    ok: r.ok,
    processed: r.processed ?? 0,
    failed: r.failed ?? 0,
    error: r.error?.slice(0, 500) ?? null,
  });
}

/** Record the scheduled poll's per-courier results (summary.byCourier is keyed by courier code). */
export async function recordPollRuns(db: Db, byCourier: Record<string, { ok: number; failed: number; skipped: number }>, errors: { shipmentId: string; message: string }[], startedAt: Date) {
  const codes = Object.keys(byCourier);
  if (!codes.length) return;
  const { data } = await db.from("couriers").select("id, code").in("code", codes);
  for (const c of data ?? []) {
    const s = byCourier[c.code]!;
    if (s.ok + s.failed === 0) continue;
    await recordSyncRun(db, c.id, "POLL", { ok: s.failed === 0, processed: s.ok + s.failed, failed: s.failed, error: s.failed ? (errors[0]?.message ?? "some tracking calls failed") : null, startedAt });
  }
}

export interface SyncNowResult {
  imported: number;
  refreshed: number;
  failed: number;
  skipped: number;
  errors: string[];
}

/**
 * "Sync now" for one courier: import new orders (couriers whose API can list them: Shipway),
 * then refresh tracking for its active real shipments, oldest update first, within ~45 s.
 */
export async function syncCourierNow(db: Db, courierId: string): Promise<SyncNowResult> {
  const startedAt = new Date();
  const out: SyncNowResult = { imported: 0, refreshed: 0, failed: 0, skipped: 0, errors: [] };
  const { data: courier } = await db.from("couriers").select("id, code, adapter_key").eq("id", courierId).maybeSingle();
  if (!courier) throw new Error("Courier not found");
  if (courier.adapter_key === "shipway") {
    try {
      const r = await syncShipwayOrders(db, { budgetMs: 15_000 });
      out.imported = r.imported;
    } catch (e) {
      out.errors.push(`Order import: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const { data: active } = await db
    .from("shipments")
    .select("id")
    .eq("courier_id", courierId)
    .eq("is_demo", false)
    .not("awb", "is", null)
    .not("current_status", "in", "(DELIVERED,RTO_DELIVERED,CANCELLED)")
    .order("current_status_at", { ascending: true })
    .limit(150);
  if (active?.length) {
    const r = await refreshMany(db, active.map((s) => s.id), 40_000);
    out.refreshed = r.ok;
    out.failed = r.failed.length;
    out.skipped = r.skipped.length;
    out.errors.push(...r.failed.slice(0, 5).map((f) => `${f.awb}: ${f.message}`));
  }
  await recordSyncRun(db, courierId, "MANUAL", { ok: out.failed === 0 && out.errors.length === 0, processed: out.refreshed + out.failed, failed: out.failed, error: out.errors[0] ?? null, startedAt });
  const now = new Date().toISOString();
  await db.from("couriers").update(out.errors.length ? { last_sync_at: now } : { last_sync_at: now, last_success_at: now }).eq("id", courierId);
  return out;
}
