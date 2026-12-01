"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import type { Permission } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { STATUS_META } from "@/lib/status";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission, type CurrentUser } from "@/server/auth/session";
import { cancelShipments } from "@/server/shipments/operations";
import { DemoShipmentError, refreshShipmentTracking } from "@/server/tracking/ingest";

export interface RefreshState {
  ok?: boolean;
  message?: string;
}

async function allowed(permission: Permission): Promise<CurrentUser | null> {
  try {
    return await requirePermission(permission);
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}
const uuid = z.uuid();
const formObject = (form: FormData) => Object.fromEntries([...form.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, typeof v === "string" ? v : v]));

export async function refreshTrackingAction(shipmentId: string): Promise<RefreshState> {
  const user = await allowed("tracking.refresh");
  if (!user) return { ok: false, message: "You don't have permission to refresh tracking." };
  const id = uuid.safeParse(shipmentId);
  if (!id.success) return { ok: false, message: "Invalid shipment." };

  const db = supabaseAdmin();
  try {
    const outcome = await refreshShipmentTracking(db, id.data);
    await audit(db, { actorId: user.id, action: "tracking.refresh", entity: "shipments", entityId: id.data, meta: { inserted: outcome.inserted, status: outcome.state.current_status } });
    revalidatePath(`/shipments/${id.data}`);
    const changed = outcome.previousStatus !== outcome.state.current_status;
    return {
      ok: true,
      message:
        outcome.inserted === 0
          ? "Up to date: no new events from the courier."
          : `${outcome.inserted} new event${outcome.inserted === 1 ? "" : "s"}${changed ? `; status is now ${STATUS_META[outcome.state.current_status].label}` : ""}.`,
    };
  } catch (e) {
    if (e instanceof DemoShipmentError) return { ok: true, message: e.message };
    return { ok: false, message: `Refresh failed: ${e instanceof Error ? e.message : "unknown error"}` };
  }
}

export async function cancelShipmentAction(shipmentId: string, localOnly: boolean, reason: string): Promise<ActionResult> {
  const user = await allowed("shipments.write");
  if (!user) return { ok: false, message: "You don't have permission to cancel shipments." };
  if (!uuid.safeParse(shipmentId).success) return { ok: false, message: "Invalid shipment." };
  const system = supabaseAdmin();
  const r = await cancelShipments(system, [shipmentId], user.fullName || user.email, { localOnly, reason: reason.slice(0, 300) || undefined });
  await audit(system, { actorId: user.id, action: "shipments.cancel", entity: "shipments", entityId: shipmentId, meta: { ok: r.ok, localOnly } });
  revalidatePath(`/shipments/${shipmentId}`);
  if (r.ok) return { ok: true, message: "Shipment cancelled." };
  return { ok: false, message: (r.failed[0] ?? r.skipped[0])?.message ?? "Not cancelled." };
}

// ---------------------------------------------------------------- notes
export async function addNoteAction(shipmentId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await allowed("exceptions.work");
  if (!user) return { ok: false, message: "You don't have permission to add notes." };
  const body = z.string().trim().min(1, "Write a note first.").max(5000).safeParse(form.get("body"));
  if (!body.success) return { ok: false, message: body.error.issues[0]!.message };
  if (!uuid.safeParse(shipmentId).success) return { ok: false, message: "Invalid shipment." };
  const db = await supabaseServer();
  const { error } = await db.from("shipment_notes").insert({ shipment_id: shipmentId, author_id: user.id, body: body.data });
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/shipments/${shipmentId}`);
  return { ok: true, message: "Note added." };
}

export async function deleteNoteAction(shipmentId: string, noteId: string): Promise<ActionResult> {
  const user = await allowed("exceptions.work");
  if (!user || !uuid.safeParse(noteId).success) return { ok: false, message: "Not allowed." };
  const db = await supabaseServer();
  const { error } = await db.from("shipment_notes").delete().eq("id", noteId);
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/shipments/${shipmentId}`);
  return { ok: true, message: "Note deleted." };
}

// ---------------------------------------------------------------- COD
const codSchema = z.object({
  status: z.enum(["PENDING", "COLLECTED", "REMITTED", "DISPUTED"]),
  remittance_ref: z.string().trim().max(100).optional().transform((v) => v || null),
  remitted_amount: z.union([z.literal(""), z.coerce.number().min(0)]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  notes: z.string().trim().max(1000).optional().transform((v) => v || null),
});

export async function updateCodAction(shipmentId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await allowed("cod.reconcile");
  if (!user) return { ok: false, message: "You don't have permission to update COD." };
  const parsed = codSchema.safeParse(formObject(form));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  if (parsed.data.status === "REMITTED" && !parsed.data.remittance_ref) return { ok: false, message: "Enter the remittance reference (UTR) to mark it remitted." };
  const db = await supabaseServer();
  const { data: s } = await db.from("shipments").select("cod_amount, currency, delivered_at").eq("id", shipmentId).maybeSingle();
  if (!s) return { ok: false, message: "Shipment not found." };
  const now = new Date().toISOString();
  const { data: existing } = await db.from("cod_records").select("collected_at, remitted_at").eq("shipment_id", shipmentId).maybeSingle();
  const { error } = await db.from("cod_records").upsert(
    {
      shipment_id: shipmentId,
      amount: s.cod_amount ?? 0,
      currency: s.currency,
      ...parsed.data,
      collected_at: ["COLLECTED", "REMITTED"].includes(parsed.data.status) ? (existing?.collected_at ?? s.delivered_at ?? now) : null,
      remitted_at: parsed.data.status === "REMITTED" ? (existing?.remitted_at ?? now) : null,
      remitted_amount: parsed.data.status === "REMITTED" ? (parsed.data.remitted_amount ?? s.cod_amount) : parsed.data.remitted_amount,
      updated_by: user.id,
    },
    { onConflict: "shipment_id" },
  );
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/shipments/${shipmentId}`);
  revalidatePath("/cod-returns");
  return { ok: true, message: "COD updated." };
}

// ---------------------------------------------------------------- RTO
const rtoSchema = z.object({
  reason_code: z.enum(["CUSTOMER_REFUSED", "NOT_AVAILABLE", "ADDRESS_ISSUE", "COD_NOT_READY", "DAMAGED", "OTHER"]),
  reason: z.string().trim().max(500).optional().transform((v) => v || null),
  status: z.enum(["INITIATED", "IN_TRANSIT", "RECEIVED", "CLOSED"]),
  condition: z.union([z.literal(""), z.enum(["GOOD", "DAMAGED", "PARTIAL", "MISSING"])]).optional().transform((v) => v || null),
  notes: z.string().trim().max(1000).optional().transform((v) => v || null),
});

export async function updateRtoAction(shipmentId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await allowed("shipments.write");
  if (!user) return { ok: false, message: "You don't have permission to update returns." };
  const parsed = rtoSchema.safeParse(formObject(form));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const db = await supabaseServer();
  const { data: existing } = await db.from("rto_records").select("received_at").eq("shipment_id", shipmentId).maybeSingle();
  const { error } = await db.from("rto_records").upsert(
    {
      shipment_id: shipmentId,
      ...parsed.data,
      received_at: ["RECEIVED", "CLOSED"].includes(parsed.data.status) ? (existing?.received_at ?? new Date().toISOString()) : null,
      updated_by: user.id,
    },
    { onConflict: "shipment_id" },
  );
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/shipments/${shipmentId}`);
  revalidatePath("/cod-returns");
  return { ok: true, message: "Return (RTO) record saved." };
}

// ---------------------------------------------------------------- POD
const POD_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "application/pdf": "pdf" };

export async function savePodAction(shipmentId: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await allowed("shipments.write");
  if (!user) return { ok: false, message: "You don't have permission to record a POD." };
  if (!uuid.safeParse(shipmentId).success) return { ok: false, message: "Invalid shipment." };
  const fields = z
    .object({
      receiver_name: z.string().trim().max(200).optional().transform((v) => v || null),
      relation: z.string().trim().max(100).optional().transform((v) => v || null),
      otp_verified: z.string().optional().transform((v) => v === "on"),
    })
    .safeParse({ receiver_name: form.get("receiver_name") ?? undefined, relation: form.get("relation") ?? undefined, otp_verified: form.get("otp_verified") ?? undefined });
  if (!fields.success) return { ok: false, message: fields.error.issues[0]!.message };

  const system = supabaseAdmin();
  const upload = async (name: "signature" | "photo"): Promise<string | null | ActionResult> => {
    const file = form.get(name);
    if (!(file instanceof File) || file.size === 0) return null;
    const ext = POD_TYPES[file.type];
    if (!ext) return { ok: false, message: `The ${name} must be a PNG, JPG, WebP or PDF file.` };
    if (file.size > 4 * 1024 * 1024) return { ok: false, message: `The ${name} file must be smaller than 4 MB.` };
    const path = `${shipmentId}/${name}-${Date.now()}.${ext}`;
    const { error } = await system.storage.from("pods").upload(path, await file.arrayBuffer(), { contentType: file.type });
    if (error) return { ok: false, message: `Upload failed: ${error.message}` };
    return path;
  };
  const signature = await upload("signature");
  if (signature && typeof signature === "object") return signature;
  const photo = await upload("photo");
  if (photo && typeof photo === "object") return photo;

  const db = await supabaseServer();
  const { data: s } = await db.from("shipments").select("delivered_at").eq("id", shipmentId).maybeSingle();
  const { data: existing } = await db.from("proof_of_delivery").select("signature_path, photo_path").eq("shipment_id", shipmentId).maybeSingle();
  const { error } = await db.from("proof_of_delivery").upsert(
    {
      shipment_id: shipmentId,
      ...fields.data,
      delivered_at: s?.delivered_at ?? null,
      signature_path: (signature as string | null) ?? existing?.signature_path ?? null,
      photo_path: (photo as string | null) ?? existing?.photo_path ?? null,
    },
    { onConflict: "shipment_id" },
  );
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/shipments/${shipmentId}`);
  return { ok: true, message: "Proof of delivery saved." };
}
