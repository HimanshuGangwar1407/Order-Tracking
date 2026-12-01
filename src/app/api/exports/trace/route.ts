import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { getCurrentUser } from "@/server/auth/session";
import { downloadResponse, isExportFormat } from "@/server/exports/formats";
import { getAppSettings } from "@/server/settings";
import { parseTraceFilters, traceProducts, traceTable } from "@/server/trace/trace";

export const maxDuration = 60;

/** GET /api/exports/trace?q=<sku|product|batch>&exact=1&format=xlsx|csv|pdf */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user === "inactive") return Response.json({ error: "sign in required" }, { status: 401 });
  const format = request.nextUrl.searchParams.get("format") ?? "xlsx";
  if (!isExportFormat(format)) return Response.json({ error: "format must be csv, xlsx or pdf" }, { status: 400 });
  const filters = parseTraceFilters(Object.fromEntries(request.nextUrl.searchParams));
  if (filters.q.length < 2) return Response.json({ error: "search for at least 2 characters" }, { status: 400 });
  const rows = await traceProducts(filters);
  const settings = await getAppSettings();
  await audit(supabaseAdmin(), { actorId: user.id, action: "export.trace", entity: "shipment_items", meta: { q: filters.q, format, rows: rows.length } });
  return downloadResponse(traceTable(rows, filters.q, settings.timezone), format, `product-trace-${filters.q}`);
}
