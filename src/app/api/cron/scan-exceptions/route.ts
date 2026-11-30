import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isCronRequest } from "@/server/cron/auth";
import { scanExceptions } from "@/server/exceptions/engine";

/**
 * Exception scan (SLA breach, no scan, failed delivery, address issues, RTO, lost/damaged,
 * unknown statuses). pg_cron every 30 minutes (migration 20261130000006), or
 * `npm run cron:exceptions` locally. Protected by the x-cron-secret header.
 */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isCronRequest(request.headers)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    const result = await scanExceptions(supabaseAdmin());
    console.log("[cron] scan-exceptions", JSON.stringify({ ...result, ms: Date.now() - started }));
    return Response.json({ ...result, ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[cron] scan-exceptions failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
