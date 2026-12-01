"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { addShipments, findExisting, listAddableCouriers, type AddSummary } from "@/server/shipments/add";
import { buildRow, parseBulkShipments, type BulkRow } from "@/server/shipments/bulk";
import { detectCouriers } from "@/server/shipments/detect";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";

const MAX_TEXT = 2_000_000;

export interface PreviewRow extends BulkRow {
  existing: boolean;
}

export interface PreviewState {
  ok: boolean;
  message?: string;
  rows?: PreviewRow[];
  columns?: Record<string, string>;
  problems?: string[];
}

export interface AddState {
  ok: boolean;
  message: string;
  summary?: AddSummary;
}

const inputSchema = z.object({
  text: z.string().max(MAX_TEXT, "That's too much text for one import (max ~2 MB)."),
  defaultCourierId: z.union([z.uuid(), z.literal("auto")]).nullable(),
});

const NO_COURIER = /^no courier/;

/**
 * "Detect automatically": rows whose only problem is a missing courier get one from the AWB
 * format and the couriers' own tracking APIs (read-only).
 */
async function parseWithDetection(text: string, defaultCourierId: string | null, couriers: Awaited<ReturnType<typeof listAddableCouriers>>) {
  const auto = defaultCourierId === "auto";
  const parsed = parseBulkShipments(text, couriers, auto ? null : defaultCourierId);
  if (!auto) return parsed;
  const pending = parsed.rows.filter((r) => r.errors.length === 1 && NO_COURIER.test(r.errors[0]!));
  if (!pending.length) return parsed;
  const { data: rows } = await supabaseAdmin().from("couriers").select("id, code, adapter_key, settings").in("id", couriers.map((c) => c.id));
  const adapterFor = (code: string) => {
    const c = rows?.find((r) => r.code === code);
    if (!c || !findCourierDefinition(c.adapter_key)) return null;
    try {
      return createConfiguredAdapter(c.adapter_key, (c.settings ?? {}) as Record<string, unknown>);
    } catch {
      return null;
    }
  };
  const found = await detectCouriers(pending.map((r) => r.awb), couriers, adapterFor, { maxProbes: 90, budgetMs: 25_000 });
  for (const r of pending) {
    const id = found.get(r.awb);
    const courier = couriers.find((c) => c.id === id);
    if (courier) {
      r.courierId = courier.id;
      r.courierName = `${courier.name} (detected)`;
      r.errors = [];
    } else r.errors = ["couldn't detect the courier: none of the connected couriers knows this AWB yet. Choose the courier instead"];
  }
  return parsed;
}

async function authorise(): Promise<{ userId: string } | { error: string }> {
  try {
    return { userId: (await requirePermission("shipments.write")).id };
  } catch (e) {
    if (e instanceof ForbiddenError) return { error: "You don't have permission to add shipments." };
    throw e;
  }
}

/** Parse the pasted/uploaded rows and show what would be imported (nothing is saved). */
export async function previewBulkAction(text: string, defaultCourierId: string | null): Promise<PreviewState> {
  const auth = await authorise();
  if ("error" in auth) return { ok: false, message: auth.error };
  const input = inputSchema.safeParse({ text, defaultCourierId: defaultCourierId || null });
  if (!input.success) return { ok: false, message: input.error.issues[0]!.message };

  const db = await supabaseServer();
  const couriers = await listAddableCouriers(db);
  const parsed = await parseWithDetection(input.data.text, input.data.defaultCourierId, couriers);
  const existing = await findExisting(db, parsed.rows);
  return {
    ok: true,
    rows: parsed.rows.map((r) => ({ ...r, existing: existing.has(`${r.courierId}|${r.awb}`) })),
    columns: parsed.columns as Record<string, string>,
    problems: parsed.problems,
  };
}

/** Import the valid rows (re-parsed on the server), then fetch their tracking. */
export async function importBulkAction(text: string, defaultCourierId: string | null): Promise<AddState> {
  const auth = await authorise();
  if ("error" in auth) return { ok: false, message: auth.error };
  const input = inputSchema.safeParse({ text, defaultCourierId: defaultCourierId || null });
  if (!input.success) return { ok: false, message: input.error.issues[0]!.message };

  const db = await supabaseServer();
  const couriers = await listAddableCouriers(db);
  const parsed = await parseWithDetection(input.data.text, input.data.defaultCourierId, couriers);
  const skippedInvalid = parsed.rows.filter((r) => r.errors.length > 0).length;
  if (parsed.rows.length === skippedInvalid) return { ok: false, message: "No valid rows to import: fix the rows marked in red." };
  return save(db, parsed.rows, auth.userId, "shipments.import", skippedInvalid);
}

const singleSchema = z.object({
  courierId: z.uuid("Choose a courier."),
  awb: z.string(),
  orderNo: z.string().max(100).optional(),
  name: z.string().max(200).optional(),
  phone: z.string().max(30).optional(),
  city: z.string().max(100).optional(),
  pincode: z.string().max(10).optional(),
});

/** Add one shipment from the form. */
export async function addOneAction(_prev: AddState | null, form: FormData): Promise<AddState> {
  const auth = await authorise();
  if ("error" in auth) return { ok: false, message: auth.error };
  const input = singleSchema.safeParse(Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)])));
  if (!input.success) return { ok: false, message: input.error.issues[0]!.message };

  const db = await supabaseServer();
  const couriers = await listAddableCouriers(db);
  const courier = couriers.find((c) => c.id === input.data.courierId) ?? null;
  if (!courier) return { ok: false, message: "Choose a courier." };
  const row = buildRow({ ...input.data, courier: null }, couriers, courier, 1);
  if (row.errors.length) return { ok: false, message: `Not added: ${row.errors.join("; ")}.` };
  return save(db, [row], auth.userId, "shipments.add", 0);
}

async function save(
  db: Awaited<ReturnType<typeof supabaseServer>>,
  rows: BulkRow[],
  userId: string,
  action: string,
  skippedInvalid: number,
): Promise<AddState> {
  const system = supabaseAdmin();
  let summary: AddSummary;
  try {
    summary = await addShipments(db, system, rows, userId);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Saving failed." };
  }
  await audit(system, {
    actorId: userId,
    action,
    entity: "shipments",
    entityId: summary.firstId,
    meta: { added: summary.added, existing: summary.existing, tracked: summary.tracked, skippedInvalid },
  });
  revalidatePath("/shipments");
  revalidatePath("/dashboard");

  const parts = [`${summary.added} shipment${summary.added === 1 ? "" : "s"} added`];
  if (summary.existing) parts.push(`${summary.existing} already in the app`);
  if (skippedInvalid) parts.push(`${skippedInvalid} row${skippedInvalid === 1 ? "" : "s"} skipped (errors)`);
  if (summary.tracked) parts.push(`tracking fetched for ${summary.tracked}`);
  if (summary.queued) parts.push(`${summary.queued} more will be tracked within 15 minutes`);
  if (summary.trackingErrors.length) parts.push(`${summary.trackingErrors.length} couldn't be tracked yet (see below)`);
  return { ok: summary.added > 0 || summary.existing > 0, message: `${parts.join(" · ")}.`, summary };
}
