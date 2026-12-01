import type { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { getCurrentUser } from "@/server/auth/session";
import { composeLabels, type LabelFile } from "@/server/labels/compose";
import { getShipmentLabel } from "@/server/labels/shipment-label";

export const maxDuration = 60;

/** GET /api/labels?ids=<id>,<id>…&size=4x6|a4: several shipments' labels in one PDF (bulk printing). */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user === "inactive") return Response.json({ error: "sign in required" }, { status: 401 });
  const ids = (request.nextUrl.searchParams.get("ids") ?? "").split(",").filter((v) => /^[0-9a-f-]{36}$/i.test(v)).slice(0, 200);
  if (!ids.length) return Response.json({ error: "no shipments" }, { status: 400 });
  const size = request.nextUrl.searchParams.get("size") === "a4" ? "a4" : "4x6";
  const userDb = await supabaseServer();
  const system = supabaseAdmin();
  const files: LabelFile[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const l = await getShipmentLabel(userDb, system, id);
    if ("error" in l) missing.push(id);
    else files.push(l);
  }
  if (!files.length) return Response.json({ error: "none of these shipments has a label yet" }, { status: 404 });
  const pdf = await composeLabels(files, size);
  await audit(system, { actorId: user.id, action: "label.download", entity: "shipments", meta: { bulk: files.length, size, missing: missing.length } });
  return new Response(Buffer.from(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="labels-${files.length}.pdf"`, "cache-control": "private, no-store" } });
}
