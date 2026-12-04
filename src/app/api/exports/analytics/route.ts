import type { NextRequest } from "next/server";
import { can } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { getCurrentUser } from "@/server/auth/session";
import { parseAnalyticsParams } from "@/server/analytics/filters";
import { canSeeCosts, loadOrderRows } from "@/server/analytics/load";
import { analyticsTable, ANALYTICS_VIEWS, WORKBOOK_VIEWS, type AnalyticsView } from "@/server/analytics/tables";
import { CONTENT_TYPES, downloadResponse, exportFilename, isExportFormat, toXlsxWorkbook } from "@/server/exports/formats";

export const maxDuration = 60;

/**
 * GET /api/exports/analytics?view=<summary|orders|couriers|…|all>&format=xlsx|csv|pdf&<the page's filters>.
 * The same tables the Analytics page shows. view=all: the whole current view as one Excel
 * workbook (one sheet per table, incl. every order with all charge columns).
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user === "inactive") return Response.json({ error: "sign in required" }, { status: 401 });
  if (!can(user.role, "analytics.read")) return Response.json({ error: "not allowed" }, { status: 403 });
  const system = supabaseAdmin();
  const { data: app } = await system.from("app_settings").select("sales_can_see_costs").maybeSingle();
  if (!canSeeCosts(user.role, app?.sales_can_see_costs ?? false)) return Response.json({ error: "not allowed" }, { status: 403 });

  const sp = Object.fromEntries(request.nextUrl.searchParams);
  const format = sp.format ?? "xlsx";
  if (!isExportFormat(format)) return Response.json({ error: "format must be csv, xlsx or pdf" }, { status: 400 });
  const all = sp.view === "all";
  const view = (ANALYTICS_VIEWS as readonly string[]).includes(sp.view ?? "") ? (sp.view as AnalyticsView) : null;
  if (!all && !view) return Response.json({ error: "unknown view" }, { status: 404 });
  if (all && format !== "xlsx") return Response.json({ error: "the whole view exports as xlsx only" }, { status: 400 });

  const { range, filters, status, grain } = parseAnalyticsParams(sp);
  const { rows } = await loadOrderRows(system, filters, status);
  const opts = { subtitle: `${range.from} to ${range.to}`, grain };
  const base = `delivery-analytics-${all ? "view" : view}-${range.from}-to-${range.to}`;
  await audit(system, { actorId: user.id, action: "export.analytics", entity: "reports", meta: { view: sp.view, format, orders: rows.length, from: range.from, to: range.to, status } });
  if (all) {
    const body = await toXlsxWorkbook(WORKBOOK_VIEWS.map((v) => analyticsTable(v, rows, opts)));
    return new Response(Buffer.from(body), { headers: { "content-type": CONTENT_TYPES.xlsx, "content-disposition": `attachment; filename="${exportFilename(base, "xlsx")}"`, "cache-control": "no-store" } });
  }
  return downloadResponse(analyticsTable(view!, rows, opts), format, base);
}
