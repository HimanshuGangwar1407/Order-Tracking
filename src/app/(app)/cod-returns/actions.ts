"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { supabaseServer } from "@/lib/supabase/server";
import { ForbiddenError, requirePermission } from "@/server/auth/session";

/** Quick return update from the list: status and condition. */
export async function updateReturnAction(id: string, status: string, condition: string): Promise<ActionResult> {
  try {
    await requirePermission("shipments.write");
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "You don't have permission to update returns." };
    throw e;
  }
  const parsed = z
    .object({ id: z.uuid(), status: z.enum(["INITIATED", "IN_TRANSIT", "RECEIVED", "CLOSED"]), condition: z.union([z.literal(""), z.enum(["GOOD", "DAMAGED", "PARTIAL", "MISSING"])]) })
    .safeParse({ id, status, condition });
  if (!parsed.success) return { ok: false, message: "Invalid update." };
  const db = await supabaseServer();
  const { data: cur } = await db.from("rto_records").select("received_at").eq("id", id).maybeSingle();
  const received = ["RECEIVED", "CLOSED"].includes(parsed.data.status);
  const { error } = await db
    .from("rto_records")
    .update({ status: parsed.data.status, condition: parsed.data.condition || null, received_at: received ? (cur?.received_at ?? new Date().toISOString()) : null })
    .eq("id", id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/cod-returns");
  return { ok: true, message: "Return updated." };
}
