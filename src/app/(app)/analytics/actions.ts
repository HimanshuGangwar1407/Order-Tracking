"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/components/forms";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { estimateMissingCosts } from "@/server/analytics/estimate";
import { refreshAnalytics } from "@/server/analytics/load";

async function admin() {
  try {
    return await requirePermission("settings.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

/** Rebuild the analytics fact tables now (pg_cron does it every 30 minutes). */
export async function refreshAnalyticsAction(): Promise<ActionResult> {
  try {
    await requirePermission("analytics.read");
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "No access." };
    throw e;
  }
  await refreshAnalytics(supabaseAdmin());
  revalidatePath("/analytics");
  return { ok: true, message: "Analytics refreshed." };
}

/**
 * Estimate shipping costs for shipments that have none (today's courier rates, read-only; else
 * the rate card). One batch per click (~40 s); the result says how many are left.
 */
export async function estimateCostsAction(): Promise<ActionResult & { remaining?: number }> {
  const user = await admin();
  if (!user) return { ok: false, message: "Only administrators can estimate costs." };
  const system = supabaseAdmin();
  const r = await estimateMissingCosts(system, { budgetMs: 40_000 });
  await refreshAnalytics(system);
  await audit(system, { actorId: user.id, action: "analytics.estimate_costs", entity: "shipment_charges", meta: { ...r, notes: r.notes.slice(0, 5) } });
  revalidatePath("/analytics");
  return { ok: true, remaining: r.remaining, message: `Estimated shipping cost for ${r.estimated} shipment${r.estimated === 1 ? "" : "s"}${r.skipped ? `, ${r.skipped} without a usable quote` : ""}${r.remaining ? `; ${r.remaining} left: click again` : ""}.` };
}
