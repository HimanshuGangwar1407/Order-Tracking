import type { NextRequest } from "next/server";
import { can } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { getCurrentUser } from "@/server/auth/session";
import { showFilter } from "@/server/analytics/filters";
import { canSeeCosts } from "@/server/analytics/load";
import { analyticsTable, ANALYTICS_VIEWS, WORKBOOK_VIEWS, type AnalyticsView } from "@/server/analytics/tables";
import { loadView } from "@/server/analytics/view";
import { CONTENT_TYPES, downloadResponse, exportFilename, isExportFormat, toXlsxWorkbook } from "@/server/exports/formats";

export const maxDuration = 60;

/**
 * GET /api/exports/analytics?view=<summary|trend|products|product_returns|couriers|orders|all>&format=xlsx|csv|pdf
 * &<the page's filters>. The same tables the Analytics page shows. view=all: the whole view as one
 * Excel workbook (one sheet per table, incl. every order with all columns).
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

  const v = await loadView(system, sp);
  const opts = { range: v.range, grain: v.grain, costsByOrderDate: v.costsByOrderDate, subtitle: `${v.range.from} to ${v.range.to}`, address: v.address };
  // The order list follows the card the user opened (show=…); every other table uses all filtered orders.
  const listed = v.show ? v.inView.filter(showFilter(v.show, (u) => v.address(u).status)) : v.inView;
  const table = (x: AnalyticsView) => analyticsTable(x, x === "orders" ? listed : v.filtered, opts);
  const base = `analytics-${all ? "view" : view}-${v.range.from}-to-${v.range.to}`;
  await audit(system, { actorId: user.id, action: "export.analytics", entity: "reports", meta: { view: sp.view, format, orders: listed.length, from: v.range.from, to: v.range.to, channel: v.filters.channel } });
  if (all) {
    const body = await toXlsxWorkbook(WORKBOOK_VIEWS.map(table));
    return new Response(Buffer.from(body), { headers: { "content-type": CONTENT_TYPES.xlsx, "content-disposition": `attachment; filename="${exportFilename(base, "xlsx")}"`, "cache-control": "no-store" } });
  }
  return downloadResponse(table(view!), format, base);
}
