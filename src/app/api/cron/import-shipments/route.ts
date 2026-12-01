import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isCronRequest } from "@/server/cron/auth";
import { importAll } from "@/server/imports/run";

/**
 * Automatic shipment import from the courier accounts (Shipway listing with a resumable 90-day
 * backfill, Ekart webhook discoveries). pg_cron every 15 minutes (migration ..._import_cron),
 * or `npm run cron:import` locally. Protected by the x-cron-secret header.
 */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isCronRequest(request.headers)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    const results = await importAll(supabaseAdmin());
    console.log("[cron] import-shipments", JSON.stringify({ results: results.map(({ courier, imported, updated, tracked, errors }) => ({ courier, imported, updated, tracked, errors: errors.length })), ms: Date.now() - started }));
    return Response.json({ results, ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[cron] import-shipments failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
