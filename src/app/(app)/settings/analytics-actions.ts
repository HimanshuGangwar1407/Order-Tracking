"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { supabaseServer } from "@/lib/supabase/server";
import { ForbiddenError, requirePermission } from "@/server/auth/session";

async function admin() {
  try {
    return await requirePermission("settings.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

const pct = (label: string, max = 100) => z.coerce.number({ error: `${label}: enter a number.` }).min(0, `${label} can't be negative.`).max(max, `${label}: at most ${max} %.`);
const schema = z.object({
  default_gst_percent: pct("Default GST rate"),
  gateway_fee_percent: pct("Gateway fee"),
  gateway_fixed_fee: z.coerce.number({ error: "Gateway fixed fee: enter an amount." }).min(0, "Gateway fixed fee can't be negative.").max(10_000),
  shopify_fee_percent: pct("Shopify fee"),
  charges_gst_percent: pct("GST on charges"),
  delivery_cost_alert_percent: pct("Delivery cost alert", 1000),
});

/**
 * Analytics settings: default GST rate, gateway / Shopify fees, GST on charges, the delivery-cost
 * alert limit, and whether Sales users may see the analytics. (Product cost and other monthly
 * costs are no longer used by Analytics: their screens were removed 2026-12-04.)
 */
export async function saveAnalyticsSettingsAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: "Only administrators can change this." };
  const p = schema.safeParse(Object.fromEntries(form));
  if (!p.success) return { ok: false, message: p.error.issues[0]!.message };
  const db = await supabaseServer();
  const { error } = await db
    .from("app_settings")
    .update({ ...p.data, sales_can_see_costs: form.get("sales_can_see_costs") === "on" })
    .eq("id", true);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: "Analytics settings saved." };
}
