import type { NextRequest } from "next/server";
import { can } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { getCurrentUser } from "@/server/auth/session";
import { parseAnalyticsParams } from "@/server/analytics/filters";
import { canSeeCosts, loadAnalytics } from "@/server/analytics/load";
import { analyticsTable, ANALYTICS_VIEWS, type AnalyticsView } from "@/server/analytics/tables";
import { downloadResponse, isExportFormat } from "@/server/exports/formats";

export const maxDuration = 60;

/**
 * GET /api/exports/analytics?view=<monthly|products|…>&format=xlsx|csv|pdf&<the page's filters>.
 * The same table the Analytics page shows; cost columns only for users who may see costs.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user === "inactive") return Response.json({ error: "sign in required" }, { status: 401 });
  if (!can(user.role, "analytics.read")) return Response.json({ error: "not allowed" }, { status: 403 });
  const sp = Object.fromEntries(request.nextUrl.searchParams);
  const format = sp.format ?? "xlsx";
  if (!isExportFormat(format)) return Response.json({ error: "format must be csv, xlsx or pdf" }, { status: 400 });
  const view = (ANALYTICS_VIEWS as readonly string[]).includes(sp.view ?? "") ? (sp.view as AnalyticsView) : null;
  if (!view) return Response.json({ error: "unknown view" }, { status: 404 });
  const system = supabaseAdmin();
  const { data: app } = await system.from("app_settings").select("sales_can_see_costs").maybeSingle();
  const costs = canSeeCosts(user.role, app?.sales_can_see_costs ?? false);
  const { range, mode, filters } = parseAnalyticsParams(sp);
  const [data, { data: couriers }] = await Promise.all([loadAnalytics(system, filters), system.from("couriers").select("id, name")]);
  const table = analyticsTable(view, data, { mode, costs, courierName: (id) => couriers?.find((c) => c.id === id)?.name ?? "Unknown", subtitle: `${range.from} to ${range.to} · values ${mode === "incl" ? "incl." : "excl."} GST` });
  await audit(system, { actorId: user.id, action: "export.analytics", entity: "reports", meta: { view, format, rows: table.rows.length, from: range.from, to: range.to, costs } });
  return downloadResponse(table, format, `analytics-${view}-${range.from}-to-${range.to}`);
}
