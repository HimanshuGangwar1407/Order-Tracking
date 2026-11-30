import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isCronRequest } from "@/server/cron/auth";
import { syncShipwayOrders } from "@/server/imports/shipway-orders";
import { recordSyncRun } from "@/server/couriers/sync";

/**
 * Import new Shipway orders as shipments. Called every 15 minutes by pg_cron → pg_net (see
 * migration 20261130000004), or locally with `npm run cron:sync-shipway`. Protected by the
 * x-cron-secret header.
 */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isCronRequest(request.headers)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const started = Date.now();
  try {
    const db = supabaseAdmin();
    const summary = await syncShipwayOrders(db);
    if (summary.configured) {
      const { data: c } = await db.from("couriers").select("id").eq("adapter_key", "shipway").limit(1).maybeSingle();
      if (c) await recordSyncRun(db, c.id, "IMPORT", { ok: true, processed: summary.imported, startedAt: new Date(started) });
    }
    console.log("[cron] sync-shipway-orders", JSON.stringify({ ...summary, ms: Date.now() - started }));
    return Response.json({ ...summary, ms: Date.now() - started });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[cron] sync-shipway-orders failed:", message);
    return Response.json({ error: message }, { status: 502 });
  }
}
