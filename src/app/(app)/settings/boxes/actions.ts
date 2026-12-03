"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { ForbiddenError, requirePermission } from "@/server/auth/session";

const dim = z.coerce.number().positive("Sizes must be above 0").max(500, "At most 500 cm");
const boxSchema = z.object({
  id: z.union([z.literal(""), z.uuid()]).optional(),
  name: z.string().trim().min(1, "Give the box a name").max(40),
  length_cm: dim,
  width_cm: dim,
  height_cm: dim,
  sort_order: z.coerce.number().int().min(0).max(999).default(0),
});

export interface BoxResult {
  ok: boolean;
  message: string;
}

async function allowed() {
  try {
    await requirePermission("settings.manage");
    return true;
  } catch (e) {
    if (e instanceof ForbiddenError) return false;
    throw e;
  }
}

/** Save a box preset (RLS: admin only; audited by the table trigger). */
export async function saveBoxAction(_: BoxResult | null, form: FormData): Promise<BoxResult> {
  if (!(await allowed())) return { ok: false, message: "Only administrators can manage boxes." };
  const parsed = boxSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const { id, ...row } = parsed.data;
  const db = await supabaseServer();
  const { error } = id ? await db.from("box_presets").update(row).eq("id", id) : await db.from("box_presets").insert(row);
  if (error) return { ok: false, message: /box_presets_name/.test(error.message) ? "A box with that name already exists." : error.message };
  revalidatePath("/settings/boxes");
  revalidatePath("/send");
  return { ok: true, message: `Saved ${row.name}.` };
}

export async function deleteBoxAction(id: string): Promise<BoxResult> {
  if (!(await allowed())) return { ok: false, message: "Only administrators can manage boxes." };
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Unknown box." };
  const db = await supabaseServer();
  const { error } = await db.from("box_presets").delete().eq("id", id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/settings/boxes");
  revalidatePath("/send");
  return { ok: true, message: "Deleted." };
}
