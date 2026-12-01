import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { getCurrentUser } from "@/server/auth/session";
import { downloadResponse, isExportFormat } from "@/server/exports/formats";
import { shipmentsTable } from "@/server/exports/shipments";
import { getAppSettings } from "@/server/settings";
import { listAllShipments, listShipmentsByIds, parseShipmentFilters } from "@/server/shipments/queries";

export const maxDuration = 60;

/**
 * GET /api/exports/shipments?format=csv|xlsx|pdf&<list filters>   all matching (max 5000)
 * GET /api/exports/shipments?format=…&ids=<uuid>,<uuid>           selected shipments
 * Signed-in users only; RLS applies (session client).
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user === "inactive") return Response.json({ error: "sign in required" }, { status: 401 });
  const sp = request.nextUrl.searchParams;
  const format = sp.get("format") ?? "xlsx";
  if (!isExportFormat(format)) return Response.json({ error: "format must be csv, xlsx or pdf" }, { status: 400 });

  const ids = (sp.get("ids") ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  const filters = parseShipmentFilters(Object.fromEntries(sp));
  const rows = ids.length ? await listShipmentsByIds(ids) : await listAllShipments(filters);
  const settings = await getAppSettings();
  await audit(supabaseAdmin(), { actorId: user.id, action: "export.shipments", entity: "shipments", meta: { format, rows: rows.length, selected: ids.length > 0 } });
  return downloadResponse(shipmentsTable(rows, settings.timezone, `${rows.length} shipments · exported ${new Date().toISOString().slice(0, 10)}`), format, "shipments");
}
