"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import type { Json } from "@/lib/supabase/database.types";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { readSpreadsheet } from "@/server/shipments/import";
import { parseRateCard } from "@/server/shipping/rate-card";

const rulesSchema = z.object({
  cod_percent: z.coerce.number().min(0).max(100),
  cod_min: z.coerce.number().min(0).max(100_000),
  fuel_percent: z.coerce.number().min(0).max(100),
  gst_percent: z.coerce.number().min(0).max(100),
});

/** Upload (or replace) a courier's rate card: CSV/Excel slabs + COD / fuel / GST rules. Admin only. */
export async function saveRateCardAction(courierId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  let user;
  try {
    user = await requirePermission("couriers.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "Only administrators can change rate cards." };
    throw e;
  }
  if (!z.uuid().safeParse(courierId).success) return { ok: false, message: "Invalid courier." };
  const rules = rulesSchema.safeParse(Object.fromEntries(form));
  if (!rules.success) return { ok: false, message: rules.error.issues[0]!.message };
  const db = await supabaseServer();
  const file = form.get("file");
  let slabs: unknown = undefined;
  if (file instanceof File && file.size > 0) {
    if (file.size > 2 * 1024 * 1024) return { ok: false, message: "The file is larger than 2 MB." };
    const parsed = parseRateCard(await readSpreadsheet(file.name, await file.arrayBuffer()));
    if (parsed.problems.length && !parsed.slabs.length) return { ok: false, message: parsed.problems[0]! };
    if (parsed.problems.length) return { ok: false, message: `Fix the file first: ${parsed.problems.slice(0, 3).join(" ")}` };
    slabs = parsed.slabs;
  }
  const { data: existing } = await db.from("rate_cards").select("id").eq("courier_id", courierId).maybeSingle();
  if (!existing && slabs === undefined) return { ok: false, message: "Choose the rate card file (CSV or Excel)." };
  const row = { ...rules.data, uploaded_by: user.id, ...(slabs !== undefined ? { slabs: slabs as NonNullable<Json> } : {}) };
  const res = existing ? await db.from("rate_cards").update(row).eq("id", existing.id) : await db.from("rate_cards").insert({ courier_id: courierId, slabs: slabs as NonNullable<Json>, ...rules.data, uploaded_by: user.id });
  if (res.error) return { ok: false, message: res.error.message };
  await audit(supabaseAdmin(), { actorId: user.id, action: "rate_card.save", entity: "rate_cards", meta: { courier: courierId, slabs: Array.isArray(slabs) ? slabs.length : "unchanged" } });
  revalidatePath(`/couriers/${courierId}/rate-card`);
  return { ok: true, message: Array.isArray(slabs) ? `Rate card saved: ${slabs.length} slabs.` : "Rate card rules saved." };
}
