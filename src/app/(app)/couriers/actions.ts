"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createConfiguredAdapter } from "@/lib/couriers/registry";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";

export interface TestConnectionState {
  ok?: boolean;
  message?: string;
}

/**
 * "Test connection" on the Couriers page: builds the adapter from env credentials and runs its
 * read-only testConnection(). The outcome is recorded as the courier's last sync (success or
 * error) so the page's Connected / Error status reflects it. Admin only.
 */
export async function testCourierConnectionAction(courierId: string): Promise<TestConnectionState> {
  let userId: string;
  try {
    userId = (await requirePermission("couriers.manage")).id;
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "Only admins can test courier connections." };
    throw e;
  }
  const id = z.uuid().safeParse(courierId);
  if (!id.success) return { ok: false, message: "Invalid courier." };

  const db = supabaseAdmin();
  const { data: courier, error } = await db.from("couriers").select("id, code, adapter_key, settings").eq("id", id.data).maybeSingle();
  if (error || !courier) return { ok: false, message: "Courier not found." };

  let result: { ok: boolean; message: string };
  try {
    const adapter = createConfiguredAdapter(courier.adapter_key, (courier.settings ?? {}) as Record<string, unknown>);
    result = await adapter.testConnection();
  } catch (e) {
    result = { ok: false, message: e instanceof Error ? e.message : "Unknown error" };
  }

  const now = new Date().toISOString();
  await db
    .from("couriers")
    .update(
      result.ok
        ? { last_sync_at: now, last_success_at: now }
        : { last_sync_at: now, last_error: result.message.slice(0, 500), last_error_at: now },
    )
    .eq("id", courier.id);
  await audit(db, {
    actorId: userId,
    action: "courier.test_connection",
    entity: "couriers",
    entityId: courier.id,
    meta: { code: courier.code, ok: result.ok },
  });
  revalidatePath("/couriers");
  return result;
}
