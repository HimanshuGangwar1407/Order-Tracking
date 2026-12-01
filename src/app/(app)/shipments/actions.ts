"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { cancelShipments, refreshMany, type BulkOutcome } from "@/server/shipments/operations";

export interface BulkResult {
  ok: boolean;
  message: string;
  details?: BulkOutcome;
}

const idsSchema = z.array(z.uuid()).min(1, "Select at least one shipment.").max(200, "Select at most 200 shipments at a time.");

function summarise(verb: string, r: BulkOutcome): string {
  const parts = [`${r.ok} ${verb}`];
  if (r.skipped.length) parts.push(`${r.skipped.length} skipped`);
  if (r.failed.length) parts.push(`${r.failed.length} failed`);
  return `${parts.join(" · ")}.`;
}

export async function bulkRefreshAction(ids: string[]): Promise<BulkResult> {
  let userId: string;
  try {
    userId = (await requirePermission("tracking.refresh")).id;
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "You don't have permission to refresh tracking." };
    throw e;
  }
  const parsed = idsSchema.safeParse(ids);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const system = supabaseAdmin();
  const result = await refreshMany(system, parsed.data);
  await audit(system, { actorId: userId, action: "tracking.bulk_refresh", entity: "shipments", meta: { requested: parsed.data.length, ok: result.ok, failed: result.failed.length } });
  revalidatePath("/shipments");
  return { ok: result.failed.length === 0, message: summarise("refreshed", result), details: result };
}

export async function bulkCancelAction(ids: string[], localOnly: boolean, reason: string): Promise<BulkResult> {
  let user: { id: string; fullName: string; email: string };
  try {
    user = await requirePermission("shipments.write");
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "You don't have permission to cancel shipments." };
    throw e;
  }
  const parsed = idsSchema.safeParse(ids);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const system = supabaseAdmin();
  const result = await cancelShipments(system, parsed.data, user.fullName || user.email, { localOnly, reason: reason.trim().slice(0, 300) || undefined });
  await audit(system, { actorId: user.id, action: "shipments.cancel", entity: "shipments", meta: { requested: parsed.data.length, ok: result.ok, localOnly } });
  revalidatePath("/shipments");
  return { ok: result.failed.length === 0, message: summarise("cancelled", result), details: result };
}
