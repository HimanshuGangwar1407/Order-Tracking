"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { getProviders, renderTemplate } from "@/server/notify/providers";
import { getAppSettings } from "@/server/settings";

async function admin() {
  try {
    return await requirePermission("settings.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

export async function saveTemplateAction(templateId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: "Only administrators can edit templates." };
  const parsed = z
    .object({
      subject: z.string().trim().max(300).optional().transform((v) => v || null),
      body: z.string().trim().min(1, "The message can't be empty").max(5000),
      is_active: z.string().optional().transform((v) => v === "on"),
    })
    .safeParse({ subject: form.get("subject") ?? undefined, body: form.get("body"), is_active: form.get("is_active") ?? undefined });
  if (!parsed.success || !z.uuid().safeParse(templateId).success) return { ok: false, message: parsed.error?.issues[0]?.message ?? "Invalid template." };
  const db = await supabaseServer();
  const { error } = await db.from("notification_templates").update(parsed.data).eq("id", templateId);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/notifications");
  return { ok: true, message: "Template saved." };
}

export async function setRuleAction(ruleId: string, enabled: boolean): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: "Only administrators can change rules." };
  if (!z.uuid().safeParse(ruleId).success) return { ok: false, message: "Invalid rule." };
  const db = await supabaseServer();
  const { error } = await db.from("notification_rules").update({ is_enabled: enabled }).eq("id", ruleId);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/notifications");
  return { ok: true, message: enabled ? "Rule on." : "Rule off." };
}

/** Internal team recipients for INTERNAL rules of one channel (emails or phone numbers). */
export async function saveInternalRecipientsAction(channel: "EMAIL" | "SMS" | "WHATSAPP", _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: "Only administrators can change recipients." };
  const list = [...new Set(String(form.get("recipients") ?? "").split(/[\s,;]+/).map((v) => v.trim()).filter(Boolean))];
  const check = channel === "EMAIL" ? z.array(z.email("One of the email addresses isn't valid")) : z.array(z.string().regex(/^\+?\d{10,15}$/, "Phone numbers: digits only, with country code, e.g. +919876543210"));
  const parsed = check.max(20).safeParse(list);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const db = await supabaseServer();
  const { error } = await db.from("notification_rules").update({ internal_recipients: parsed.data }).eq("channel", channel).eq("audience", "INTERNAL");
  if (error) return { ok: false, message: error.message };
  revalidatePath("/notifications");
  return { ok: true, message: `Team recipients saved (${parsed.data.length}).` };
}

/** Send one template to the signed-in admin with sample values. */
export async function sendTestAction(templateId: string): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: "Only administrators can send tests." };
  const db = await supabaseServer();
  const { data: t } = await db.from("notification_templates").select("event, channel, subject, body").eq("id", templateId).maybeSingle();
  if (!t) return { ok: false, message: "Template not found." };
  if (t.channel !== "EMAIL") return { ok: false, message: "Test messages can be sent for email templates; SMS/WhatsApp aren't configured yet." };
  const provider = getProviders().EMAIL;
  if (!provider.configured) return { ok: false, message: "Email isn't configured: set RESEND_API_KEY and EMAIL_FROM, then redeploy." };
  const settings = await getAppSettings();
  const values = {
    customer_name: user.fullName || "Customer",
    order_no: "ORD-TEST-1",
    awb: "1490012345678",
    courier: "Delhivery",
    status: "Out for delivery",
    edd: new Date().toISOString().slice(0, 10),
    location: "Pune",
    tracking_url: `${(process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "")}/track/sample`,
    company_name: settings.companyName,
  };
  const r = await provider.send({ to: user.email, subject: `[Test] ${renderTemplate(t.subject ?? t.event, values)}`, text: renderTemplate(t.body, values) });
  await audit(supabaseAdmin(), { actorId: user.id, action: "notifications.test", entity: "notification_templates", entityId: templateId, meta: { ok: r.ok } });
  return r.ok ? { ok: true, message: `Test email sent to ${user.email}.` } : { ok: false, message: `Sending failed: ${r.error}` };
}
