"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { redateExpected } from "@/server/remittance/save";
import type { ActionResult } from "@/components/forms";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { ForbiddenError, requirePermission } from "@/server/auth/session";

async function admin(): Promise<{ id: string } | ActionResult> {
  try {
    return { id: (await requirePermission("settings.manage")).id };
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "Only administrators can change settings." };
    throw e;
  }
}
const isResult = (v: unknown): v is ActionResult => typeof v === "object" && v !== null && "ok" in v;

const optional = (max: number) =>
  z
    .string()
    .max(max)
    .transform((v) => v.trim() || null)
    .nullable()
    .optional()
    .transform((v) => v ?? null);

const companySchema = z.object({
  company_name: z.string().trim().min(1, "Enter the company name").max(120),
  brand_color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Brand colour must look like #7c3aed"),
  company_address: optional(500),
  company_phone: optional(40),
  company_email: z.union([z.literal(""), z.email("Company email is not valid")]).optional().transform((v) => v || null),
  support_email: z.union([z.literal(""), z.email("Support email is not valid")]).optional().transform((v) => v || null),
  company_website: z.union([z.literal(""), z.url("Website must be a full URL, e.g. https://example.com")]).optional().transform((v) => v || null),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === "" || /^[0-9A-Z]{15}$/.test(v), "GSTIN has 15 letters/digits")
    .optional()
    .transform((v) => v || null),
});

function formObject(form: FormData) {
  return Object.fromEntries([...form.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, typeof v === "string" ? v : ""]));
}

export async function saveCompanyAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const parsed = companySchema.safeParse(formObject(form));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const db = await supabaseServer();
  const { error } = await db.from("app_settings").update({ ...parsed.data }).eq("id", true);
  if (error) return { ok: false, message: `Saving failed: ${error.message}` };
  revalidatePath("/", "layout");
  return { ok: true, message: "Company profile saved." };
}

const trackingSchema = z.object({
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone"),
  no_scan_hours: z.coerce.number().int().min(1, "No-scan threshold: at least 1 hour").max(720),
  polling_interval_minutes: z.coerce.number().int().min(15, "Polling interval: at least 15 minutes").max(1440),
  default_sla_days: z.coerce.number().int().min(1).max(90),
  import_backfill_days: z.coerce.number().int().min(1, "Import history: at least 1 day").max(365, "Import history: at most 365 days"),
  cod_remittance_days: z.coerce.number().int().min(0, "COD remittance cycle: 0 to 90 days").max(90, "COD remittance cycle: 0 to 90 days"),
});

export async function saveTrackingSettingsAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const parsed = trackingSchema.safeParse(formObject(form));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const db = await supabaseServer();
  const { data: before } = await db.from("app_settings").select("cod_remittance_days").maybeSingle();
  const { error } = await db.from("app_settings").update({ ...parsed.data }).eq("id", true);
  if (error) return { ok: false, message: `Saving failed: ${error.message}` };
  // A new COD remittance cycle re-dates the COD couriers still owe (those without their own cycle).
  const redated = before?.cod_remittance_days !== parsed.data.cod_remittance_days ? await redateExpected(supabaseAdmin()) : 0;
  revalidatePath("/", "layout");
  return { ok: true, message: `Tracking settings saved.${redated ? ` ${redated} pending COD re-dated.` : ""}` };
}

const LOGO_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" };

/** Booking test mode: on = no real bookings (sandbox or simulated). Audited both ways. */
export async function saveBookingSettingsAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const testMode = form.get("test_mode") === "on";
  const db = await supabaseServer();
  const { error } = await db.from("app_settings").update({ test_mode: testMode }).eq("id", true);
  if (error) return { ok: false, message: `Saving failed: ${error.message}` };
  revalidatePath("/", "layout");
  return { ok: true, message: testMode ? "Test mode is on: bookings are simulated (or sent to a courier sandbox)." : "Test mode is off: bookings are real and cost money." };
}

export async function uploadLogoAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const file = form.get("logo");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose an image file." };
  const ext = LOGO_TYPES[file.type];
  if (!ext) return { ok: false, message: "Use a PNG, JPG, WebP or SVG image." };
  if (file.size > 2 * 1024 * 1024) return { ok: false, message: "The logo must be smaller than 2 MB." };

  const system = supabaseAdmin();
  const path = `logo-${Date.now()}.${ext}`;
  const { error } = await system.storage.from("branding").upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: false });
  if (error) return { ok: false, message: `Upload failed: ${error.message}` };

  const db = await supabaseServer();
  const { data: before } = await db.from("app_settings").select("logo_path").maybeSingle();
  const { error: saveError } = await db.from("app_settings").update({ logo_path: path }).eq("id", true);
  if (saveError) return { ok: false, message: `Saving failed: ${saveError.message}` };
  if (before?.logo_path) await system.storage.from("branding").remove([before.logo_path]);
  revalidatePath("/", "layout");
  return { ok: true, message: "Logo updated." };
}

export async function removeLogoAction(): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const db = await supabaseServer();
  const { data: before } = await db.from("app_settings").select("logo_path").maybeSingle();
  const { error } = await db.from("app_settings").update({ logo_path: null }).eq("id", true);
  if (error) return { ok: false, message: error.message };
  if (before?.logo_path) await supabaseAdmin().storage.from("branding").remove([before.logo_path]);
  revalidatePath("/", "layout");
  return { ok: true, message: "Logo removed." };
}

const slaSchema = z.object({
  courier_id: z.union([z.literal(""), z.uuid()]).transform((v) => v || null),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === "" || /^[A-Z]{2}$/.test(v), "Country is a 2-letter code like IN")
    .transform((v) => v || null),
  state: z
    .string()
    .trim()
    .max(80)
    .transform((v) => v || null),
  max_transit_days: z.coerce.number().int().min(1, "Days must be at least 1").max(90),
});

export async function addSlaRuleAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const parsed = slaSchema.safeParse(formObject(form));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  if (!parsed.data.courier_id && !parsed.data.country && !parsed.data.state) {
    return { ok: false, message: "Pick a courier, a country or a state (the default applies to everything else)." };
  }
  const db = await supabaseServer();
  const { error } = await db.from("sla_rules").insert(parsed.data);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/settings");
  return { ok: true, message: "SLA rule added." };
}

export async function deleteSlaRuleAction(id: string): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Invalid rule." };
  const db = await supabaseServer();
  const { error } = await db.from("sla_rules").delete().eq("id", id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/settings");
  return { ok: true, message: "SLA rule removed." };
}

/** Deletes only rows marked is_demo (database function, admin only). */
export async function removeDemoDataAction(): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const db = await supabaseServer();
  const system = supabaseAdmin();
  // Files of demo PODs/labels, removed from Storage once the rows are gone.
  const [{ data: pods }, { data: labels }] = await Promise.all([
    system.from("proof_of_delivery").select("signature_path, photo_path, shipment:shipments!inner(is_demo)").eq("shipment.is_demo", true),
    system.from("shipments").select("label_path").eq("is_demo", true).not("label_path", "is", null),
  ]);
  const { data, error } = await db.rpc("remove_demo_data");
  if (error) return { ok: false, message: `Removing demo data failed: ${error.message}` };
  const podFiles = (pods ?? []).flatMap((p) => [p.signature_path, p.photo_path]).filter((p): p is string => Boolean(p));
  const labelFiles = (labels ?? []).map((l) => l.label_path).filter((p): p is string => Boolean(p));
  for (let i = 0; i < podFiles.length; i += 100) await system.storage.from("pods").remove(podFiles.slice(i, i + 100));
  for (let i = 0; i < labelFiles.length; i += 100) await system.storage.from("labels").remove(labelFiles.slice(i, i + 100));
  const r = (data ?? {}) as { shipments?: number; customers?: number; products?: number };
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: `Demo data removed: ${r.shipments ?? 0} shipments, ${r.customers ?? 0} customers, ${r.products ?? 0} products. Your real data was not touched.`,
  };
}
