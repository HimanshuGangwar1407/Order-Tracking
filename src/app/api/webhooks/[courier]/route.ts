import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { receiveWebhook } from "@/server/webhooks/receive";

/**
 * Courier webhooks: POST /api/webhooks/<courier code>, e.g. /api/webhooks/ekart.
 * Verification is per courier (adapter.verifyWebhook); see src/server/webhooks/receive.ts.
 */
export const maxDuration = 30;

const MAX_BODY_BYTES = 512 * 1024;

export async function POST(request: NextRequest, ctx: RouteContext<"/api/webhooks/[courier]">) {
  const { courier } = await ctx.params;
  if (!/^[a-z0-9_]+$/.test(courier)) return Response.json({ error: "unknown courier" }, { status: 404 });

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return Response.json({ error: "payload too large" }, { status: 413 });
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) return Response.json({ error: "payload too large" }, { status: 413 });

  // The URL is passed for couriers verified by a token in the callback URL; it is never stored.
  const result = await receiveWebhook(supabaseAdmin(), courier, { headers: request.headers, rawBody, url: request.url });
  return Response.json(result.body, { status: result.status });
}
