import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isCronRequest } from "@/server/cron/auth";
import { pollDueShipments } from "@/server/tracking/poll";
import { recordPollRuns } from "@/server/couriers/sync";

/**
 * Scheduled tracking poll. Called every 15 minutes by pg_cron → pg_net (see migration
 * 20261130000001), or locally with `npm run cron:poll`. Protected by the x-cron-secret header.
 */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isCronRequest(request.headers)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const started = Date.now();
  const db = supabaseAdmin();
  const summary = await pollDueShipments(db);
  await recordPollRuns(db, summary.byCourier, summary.errors, new Date(started));
  console.log("[cron] poll-tracking", JSON.stringify({ ...summary, errors: summary.errors.length, ms: Date.now() - started }));
  return Response.json({ ...summary, ms: Date.now() - started });
}
