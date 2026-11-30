import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isCronRequest } from "@/server/cron/auth";
import { runDueReports } from "@/server/reports/schedules";

/** Scheduled email reports. pg_cron hourly at :05, or `npm run cron:reports` locally. */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isCronRequest(request.headers)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    const result = await runDueReports(supabaseAdmin());
    console.log("[cron] run-reports", JSON.stringify({ ...result, ms: Date.now() - started }));
    return Response.json({ ...result, ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[cron] run-reports failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
