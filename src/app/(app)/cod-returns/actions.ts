"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { supabaseServer } from "@/lib/supabase/server";
import { ForbiddenError, requirePermission } from "@/server/auth/session";

async function reconciler() {
  try {
    return await requirePermission("cod.reconcile");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

/** Bulk COD update: mark selected records collected or remitted (with the UTR / reference). */
export async function bulkCodAction(ids: string[], status: "COLLECTED" | "REMITTED" | "DISPUTED", ref: string): Promise<ActionResult> {
  const user = await reconciler();
  if (!user) return { ok: false, message: "You don't have permission to reconcile COD." };
  const parsed = z.array(z.uuid()).min(1, "Select at least one row.").max(500).safeParse(ids);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  if (status === "REMITTED" && !ref.trim()) return { ok: false, message: "Enter the remittance reference (UTR) to mark them remitted." };
  const db = await supabaseServer();
  const now = new Date().toISOString();
  const { data: rows } = await db.from("cod_records").select("id, amount, collected_at").in("id", parsed.data);
  let done = 0;
  for (const r of rows ?? []) {
    const { error } = await db
      .from("cod_records")
      .update({
        status,
        collected_at: status === "DISPUTED" ? r.collected_at : (r.collected_at ?? now),
        ...(status === "REMITTED" ? { remitted_at: now, remittance_ref: ref.trim().slice(0, 100), remitted_amount: r.amount } : {}),
        updated_by: user.id,
      })
      .eq("id", r.id);
    if (!error) done++;
  }
  revalidatePath("/cod-returns");
  return { ok: done > 0, message: `${done} COD record${done === 1 ? "" : "s"} marked ${status.toLowerCase()}.` };
}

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
