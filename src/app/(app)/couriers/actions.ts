"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createConfiguredAdapter } from "@/lib/couriers/registry";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { recordSyncRun, syncCourierNow } from "@/server/couriers/sync";
import { importCourier } from "@/server/imports/run";
import { BOOKING_FIELDS } from "@/lib/couriers/booking-fields";
import type { ActionResult } from "@/components/forms";
import type { Json } from "@/lib/supabase/database.types";

async function courierAdmin(): Promise<string | null> {
  try {
    return (await requirePermission("couriers.manage")).id;
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

/** "Sync now": import new orders where the courier can list them, then refresh active shipments. */
export async function syncNowAction(courierId: string): Promise<ActionResult> {
  const userId = await courierAdmin();
  if (!userId) return { ok: false, message: "Only admins can sync couriers." };
  if (!z.uuid().safeParse(courierId).success) return { ok: false, message: "Invalid courier." };
  const db = supabaseAdmin();
  try {
    const r = await syncCourierNow(db, courierId);
    await audit(db, { actorId: userId, action: "courier.sync_now", entity: "couriers", entityId: courierId, meta: { ...r, errors: r.errors.length } });
    revalidatePath("/couriers");
    const parts = [`${r.refreshed} shipment${r.refreshed === 1 ? "" : "s"} refreshed`];
    if (r.imported) parts.unshift(`${r.imported} new order${r.imported === 1 ? "" : "s"} imported`);
    if (r.failed) parts.push(`${r.failed} failed`);
    if (r.skipped) parts.push(`${r.skipped} left for the next scheduled sync`);
    return { ok: r.errors.length === 0, message: `${parts.join(", ")}.${r.errors[0] ? ` First error: ${r.errors[0]}` : ""}` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Sync failed." };
  }
}

/** "Import now": run this courier's automatic import (listing / webhook discoveries) right away. */
export async function importNowAction(courierId: string): Promise<ActionResult> {
  const userId = await courierAdmin();
  if (!userId) return { ok: false, message: "Only admins can run imports." };
  if (!z.uuid().safeParse(courierId).success) return { ok: false, message: "Invalid courier." };
  const db = supabaseAdmin();
  try {
    const r = await importCourier(db, courierId, { budgetMs: 45_000 });
    await audit(db, { actorId: userId, action: "courier.import_now", entity: "couriers", entityId: courierId, meta: { imported: r.imported, updated: r.updated, tracked: r.tracked, errors: r.errors.length } });
    revalidatePath("/couriers");
    revalidatePath("/shipments");
    const more = r.details.backfillDone === false ? " The 90-day backfill continues on the next run." : "";
    return {
      ok: r.errors.length === 0,
      message: `${r.imported} new, ${r.updated} updated${r.tracked ? `, tracking fetched for ${r.tracked}` : ""}.${more}${r.errors[0] ? ` First error: ${r.errors[0]}` : ""}`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Import failed." };
  }
}

/** Save the courier's booking settings (couriers.settings.create_defaults). */
export async function saveBookingSettingsAction(courierId: string, code: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const userId = await courierAdmin();
  if (!userId) return { ok: false, message: "Only admins can change courier settings." };
  if (!z.uuid().safeParse(courierId).success) return { ok: false, message: "Invalid courier." };
  const fields = BOOKING_FIELDS[code] ?? [];
  const defaults: Record<string, unknown> = {};
  for (const f of fields) {
    const raw = String(form.get(f.key) ?? "").trim();
    if (!raw) continue;
    if (f.type === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) return { ok: false, message: `${f.label} must be a number.` };
      defaults[f.key] = n;
    } else defaults[f.key] = f.alias ? { name: raw } : raw;
  }
  const extra = String(form.get("extra") ?? "").trim();
  if (extra) {
    try {
      const parsed = JSON.parse(extra);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      Object.assign(defaults, parsed);
    } catch {
      return { ok: false, message: 'Advanced fields must be a JSON object, e.g. {"key": "value"}.' };
    }
  }
  const db = supabaseAdmin();
  const { data: courier } = await db.from("couriers").select("settings").eq("id", courierId).maybeSingle();
  if (!courier) return { ok: false, message: "Courier not found." };
  const settings = { ...((courier.settings ?? {}) as Record<string, unknown>), create_defaults: defaults };
  const { error } = await db.from("couriers").update({ settings: settings as NonNullable<Json> }).eq("id", courierId);
  if (error) return { ok: false, message: error.message };
  await audit(db, { actorId: userId, action: "courier.booking_settings", entity: "couriers", entityId: courierId, meta: { keys: Object.keys(defaults) } });
  revalidatePath("/couriers");
  return { ok: true, message: "Booking settings saved." };
}

export async function setCourierEnabledAction(courierId: string, enabled: boolean): Promise<ActionResult> {
  const userId = await courierAdmin();
  if (!userId) return { ok: false, message: "Only admins can switch couriers on or off." };
  if (!z.uuid().safeParse(courierId).success) return { ok: false, message: "Invalid courier." };
  const db = supabaseAdmin();
  const { error } = await db.from("couriers").update({ is_enabled: enabled }).eq("id", courierId);
  if (error) return { ok: false, message: error.message };
  await audit(db, { actorId: userId, action: enabled ? "courier.enabled" : "courier.disabled", entity: "couriers", entityId: courierId });
  revalidatePath("/couriers");
  return { ok: true, message: enabled ? "Courier switched on." : "Courier switched off: it's no longer polled and can't be chosen for new shipments." };
}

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
  await recordSyncRun(db, courier.id, "TEST", { ok: result.ok, error: result.ok ? null : result.message });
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
