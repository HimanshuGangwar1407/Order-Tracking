"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { supabaseServer } from "@/lib/supabase/server";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { REPORTS } from "@/server/reports/reports";
import { nextRunAt } from "@/server/reports/schedules";

async function admin() {
  try {
    return await requirePermission("settings.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

const scheduleSchema = z.object({
  report_type: z.enum(REPORTS.map((r) => r.key) as [string, ...string[]]),
  format: z.enum(["xlsx", "csv", "pdf"]),
  frequency: z.enum(["DAILY", "WEEKLY"]),
  recipients: z
    .string()
    .transform((s) => [...new Set(s.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))])
    .pipe(z.array(z.email("One of the email addresses isn't valid")).min(1, "Add at least one email address").max(20, "At most 20 recipients")),
});

export async function addScheduleAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: "Only administrators can schedule reports." };
  const parsed = scheduleSchema.safeParse({ report_type: form.get("report_type"), format: form.get("format"), frequency: form.get("frequency"), recipients: String(form.get("recipients") ?? "") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const db = await supabaseServer();
  const { error } = await db.from("report_schedules").insert({ ...parsed.data, created_by: user.id, next_run_at: nextRunAt(parsed.data.frequency, new Date()) });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/reports");
  return { ok: true, message: `Scheduled: sent ${parsed.data.frequency === "DAILY" ? "every day" : "every week"} at 08:00.` };
}

export async function toggleScheduleAction(id: string, enabled: boolean): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: "Only administrators can change schedules." };
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Invalid schedule." };
  const db = await supabaseServer();
  const { error } = await db.from("report_schedules").update({ is_enabled: enabled }).eq("id", id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/reports");
  return { ok: true, message: enabled ? "Schedule resumed." : "Schedule paused." };
}

export async function deleteScheduleAction(id: string): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: "Only administrators can delete schedules." };
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Invalid schedule." };
  const db = await supabaseServer();
  const { error } = await db.from("report_schedules").delete().eq("id", id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/reports");
  return { ok: true, message: "Schedule deleted." };
}

/** Send a schedule right away (for testing the setup). */
export async function runScheduleNowAction(id: string): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: "Only administrators can run schedules." };
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Invalid schedule." };
  const db = await supabaseServer();
  const { error } = await db.from("report_schedules").update({ next_run_at: new Date(Date.now() - 1000).toISOString() }).eq("id", id);
  if (error) return { ok: false, message: error.message };
  const { supabaseAdmin } = await import("@/lib/supabase/admin");
  const { runDueReports } = await import("@/server/reports/schedules");
  const r = await runDueReports(supabaseAdmin());
  revalidatePath("/reports");
  const { data } = await db.from("report_schedules").select("last_status").eq("id", id).maybeSingle();
  return { ok: r.failed === 0 && !/^Not sent|Failed/.test(data?.last_status ?? ""), message: data?.last_status ?? "Done." };
}
