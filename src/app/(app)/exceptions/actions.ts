"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission, type CurrentUser } from "@/server/auth/session";
import { EXCEPTION_TYPES, TYPE_TITLES, scanExceptions } from "@/server/exceptions/engine";

const TYPES = EXCEPTION_TYPES;
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;

async function worker(): Promise<CurrentUser | null> {
  try {
    return await requirePermission("exceptions.work");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

export async function createExceptionAction(shipmentId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await worker();
  if (!user) return { ok: false, message: "You don't have permission to open exceptions." };
  const parsed = z
    .object({ type: z.enum(TYPES), priority: z.enum(PRIORITIES), details: z.string().trim().min(1, "Describe the problem.").max(1000) })
    .safeParse({ type: form.get("type"), priority: form.get("priority"), details: form.get("details") });
  if (!parsed.success || !z.uuid().safeParse(shipmentId).success) return { ok: false, message: parsed.error?.issues[0]?.message ?? "Invalid request." };
  const db = await supabaseServer();
  const { error } = await db.from("exceptions").insert({
    shipment_id: shipmentId,
    type: parsed.data.type,
    priority: parsed.data.priority,
    title: TYPE_TITLES[parsed.data.type],
    details: parsed.data.details,
    is_auto: false,
    assignee_id: user.id,
    status: "IN_PROGRESS",
  });
  if (error) {
    if (/exceptions_one_open/.test(error.message)) return { ok: false, message: "This shipment already has an open exception of that type: add a note to it instead." };
    return { ok: false, message: error.message };
  }
  revalidatePath(`/shipments/${shipmentId}`);
  revalidatePath("/exceptions");
  return { ok: true, message: "Exception opened and assigned to you." };
}

const updateSchema = z.object({
  status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED"]),
  priority: z.enum(PRIORITIES),
  assignee_id: z.union([z.literal(""), z.uuid()]).transform((v) => v || null),
  follow_up_at: z
    .string()
    .optional()
    .transform((v) => (v ? new Date(`${v}T09:00:00+05:30`).toISOString() : null)),
  resolution_reason: z.string().trim().max(200).optional().transform((v) => v || null),
  resolution_note: z.string().trim().max(2000).optional().transform((v) => v || null),
});

export async function updateExceptionAction(exceptionId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await worker();
  if (!user) return { ok: false, message: "You don't have permission to work exceptions." };
  if (!z.uuid().safeParse(exceptionId).success) return { ok: false, message: "Invalid exception." };
  const parsed = updateSchema.safeParse(Object.fromEntries([...form.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, String(v)])));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  if (parsed.data.status === "RESOLVED" && !parsed.data.resolution_reason) return { ok: false, message: "Choose a resolution reason to resolve the exception." };
  const db = await supabaseServer();
  const resolved = parsed.data.status === "RESOLVED";
  const { data, error } = await db
    .from("exceptions")
    .update({ ...parsed.data, resolved_at: resolved ? new Date().toISOString() : null, resolved_by: resolved ? user.id : null })
    .eq("id", exceptionId)
    .select("shipment_id")
    .maybeSingle();
  if (error) return { ok: false, message: error.message };
  revalidatePath("/exceptions");
  if (data) revalidatePath(`/shipments/${data.shipment_id}`);
  return { ok: true, message: resolved ? "Exception resolved." : "Exception updated." };
}

export async function addExceptionNoteAction(exceptionId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await worker();
  if (!user) return { ok: false, message: "You don't have permission to add notes." };
  const body = z.string().trim().min(1, "Write a note first.").max(5000).safeParse(form.get("body"));
  if (!body.success || !z.uuid().safeParse(exceptionId).success) return { ok: false, message: body.error?.issues[0]?.message ?? "Invalid request." };
  const db = await supabaseServer();
  const { error } = await db.from("exception_notes").insert({ exception_id: exceptionId, author_id: user.id, body: body.data });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/exceptions");
  return { ok: true, message: "Note added." };
}

/** Run the exception scan now (same as the scheduled job). */
export async function scanNowAction(): Promise<ActionResult> {
  const user = await worker();
  if (!user) return { ok: false, message: "You don't have permission to run the scan." };
  const r = await scanExceptions(supabaseAdmin());
  await audit(supabaseAdmin(), { actorId: user.id, action: "exceptions.scan", entity: "exceptions", meta: { ...r } });
  revalidatePath("/exceptions");
  return { ok: true, message: `Scan finished: ${r.opened} new, ${r.refreshed} still open, ${r.autoResolved} auto-resolved (${r.checked} shipments checked).` };
}
