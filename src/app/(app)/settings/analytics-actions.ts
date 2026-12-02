"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { refreshAnalytics } from "@/server/analytics/load";
import { parseProductsFile } from "@/server/analytics/imports";
import { readSpreadsheet } from "@/server/shipments/import";

async function admin() {
  try {
    return await requirePermission("settings.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}
const NO = "Only administrators can change this.";
const optMoney = z.union([z.literal(""), z.coerce.number().min(0).max(10_000_000)]).transform((v) => (v === "" ? null : v));

/** Analytics settings: default GST rate, and whether Sales users may see costs / profit. */
export async function saveAnalyticsSettingsAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  const gst = z.coerce.number().min(0).max(100).safeParse(form.get("default_gst_percent"));
  if (!gst.success) return { ok: false, message: "GST rate: 0 to 100 %." };
  const db = await supabaseServer();
  const { error } = await db.from("app_settings").update({ default_gst_percent: gst.data, sales_can_see_costs: form.get("sales_can_see_costs") === "on" }).eq("id", true);
  if (error) return { ok: false, message: error.message };
  await refreshAnalytics(supabaseAdmin());
  revalidatePath("/", "layout");
  return { ok: true, message: "Analytics settings saved." };
}

const productSchema = z.object({
  id: z.uuid(),
  cost_price: optMoney,
  selling_price: optMoney,
  category: z.string().trim().max(80).transform((v) => v || null),
  gst_percent: z.union([z.literal(""), z.coerce.number().min(0).max(100)]).transform((v) => (v === "" ? null : v)),
});

export async function saveProductAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  const p = productSchema.safeParse(Object.fromEntries(form));
  if (!p.success) return { ok: false, message: p.error.issues[0]!.message };
  const { id, ...row } = p.data;
  const db = await supabaseServer();
  const { error } = await db.from("products").update(row).eq("id", id);
  if (error) return { ok: false, message: error.message };
  await refreshAnalytics(supabaseAdmin());
  revalidatePath("/settings/products");
  return { ok: true, message: "Saved." };
}

/** Bulk upload: sku, name, cost_price, selling_price, category, gst_percent. New SKUs are added. */
export async function uploadProductsAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose the CSV or Excel file." };
  if (file.size > 4 * 1024 * 1024) return { ok: false, message: "The file is larger than 4 MB." };
  const parsed = parseProductsFile(await readSpreadsheet(file.name, await file.arrayBuffer()));
  if (parsed.problems.length && !parsed.rows.length) return { ok: false, message: parsed.problems[0]! };
  const system = supabaseAdmin();
  let updated = 0;
  let added = 0;
  for (const r of parsed.rows) {
    const { data: existing } = await system.from("products").select("id").eq("sku", r.sku).maybeSingle();
    const values = { ...(r.name ? { name: r.name } : {}), ...(r.cost_price !== undefined ? { cost_price: r.cost_price } : {}), ...(r.selling_price !== undefined ? { selling_price: r.selling_price } : {}), ...(r.category !== undefined ? { category: r.category } : {}), ...(r.gst_percent !== undefined ? { gst_percent: r.gst_percent } : {}) };
    if (existing) {
      await system.from("products").update(values).eq("id", existing.id);
      updated++;
    } else {
      await system.from("products").insert({ sku: r.sku, name: r.name || r.sku, ...values });
      added++;
    }
  }
  await refreshAnalytics(system);
  await audit(system, { actorId: user.id, action: "products.upload", entity: "products", meta: { updated, added, problems: parsed.problems.length } });
  revalidatePath("/settings/products");
  return { ok: true, message: `${updated} product${updated === 1 ? "" : "s"} updated, ${added} added.${parsed.problems.length ? ` ${parsed.problems.slice(0, 3).join(" ")}` : ""}` };
}

const costSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, "Choose the month"),
  category: z.string().trim().min(1, "Choose or type a category").max(60),
  amount: z.coerce.number().min(0, "Amount can't be negative").max(1_000_000_000),
  note: z.string().trim().max(300).optional(),
});

/** Other monthly costs (packaging, staff, marketing…): one amount per month and category. */
export async function saveCostAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  const c = costSchema.safeParse(Object.fromEntries(form));
  if (!c.success) return { ok: false, message: c.error.issues[0]!.message };
  const db = await supabaseServer();
  const { error } = await db.from("other_costs").upsert({ month: `${c.data.month}-01`, category: c.data.category, amount: c.data.amount, note: c.data.note || null }, { onConflict: "month,category" });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/settings/costs");
  return { ok: true, message: `Saved ${c.data.category} for ${c.data.month}.` };
}

export async function deleteCostAction(id: string): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: NO };
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Invalid request." };
  const db = await supabaseServer();
  await db.from("other_costs").delete().eq("id", id);
  revalidatePath("/settings/costs");
  return { ok: true, message: "Deleted." };
}
