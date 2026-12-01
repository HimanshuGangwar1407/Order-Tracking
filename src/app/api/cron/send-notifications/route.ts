import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isCronRequest } from "@/server/cron/auth";
import { sendQueued } from "@/server/notify/queue";

/** Send queued notifications. pg_cron every 5 minutes, or `npm run cron:notifications`. */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isCronRequest(request.headers)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    const result = await sendQueued(supabaseAdmin());
    console.log("[cron] send-notifications", JSON.stringify({ ...result, ms: Date.now() - started }));
    return Response.json({ ...result, ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[cron] send-notifications failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
