import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isCronRequest } from "@/server/cron/auth";
import { reconcileCod } from "@/server/remittance/reconcile";

/**
 * Daily COD reconciliation: overdue COD (delivered, past the expected remittance date, in no
 * remittance), amount mismatches and double remittances → exceptions; auto-resolves the ones that
 * no longer apply. pg_cron `cod-reconcile` at 02:40 IST (migration 20261201000008), or
 * `npm run cron:cod` locally. Protected by the x-cron-secret header. Idempotent.
 */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isCronRequest(request.headers)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    const result = await reconcileCod(supabaseAdmin());
    console.log("[cron] cod-reconcile", JSON.stringify({ ...result, ms: Date.now() - started }));
    return Response.json({ ...result, ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[cron] cod-reconcile failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
