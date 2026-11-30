import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { getCurrentUser } from "@/server/auth/session";
import { downloadResponse, isExportFormat } from "@/server/exports/formats";
import { findReport, parseRange } from "@/server/reports/reports";
import { getAppSettings } from "@/server/settings";

export const maxDuration = 60;

/** GET /api/exports/report?type=<report>&from=yyyy-mm-dd&to=yyyy-mm-dd&format=xlsx|csv|pdf */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user === "inactive") return Response.json({ error: "sign in required" }, { status: 401 });
  const sp = Object.fromEntries(request.nextUrl.searchParams);
  const format = sp.format ?? "xlsx";
  if (!isExportFormat(format)) return Response.json({ error: "format must be csv, xlsx or pdf" }, { status: 400 });
  const report = findReport(sp.type ?? "");
  if (!report) return Response.json({ error: "unknown report" }, { status: 404 });
  const range = parseRange(sp);
  const settings = await getAppSettings();
  // Session client: RLS applies to whatever the report reads.
  const { table } = await report.build(await supabaseServer(), range, settings.timezone);
  await audit(supabaseAdmin(), { actorId: user.id, action: "export.report", entity: "reports", meta: { report: report.key, format, rows: table.rows.length, ...range } });
  return downloadResponse(table, format, `${report.title}-${range.from}-to-${range.to}`);
}
