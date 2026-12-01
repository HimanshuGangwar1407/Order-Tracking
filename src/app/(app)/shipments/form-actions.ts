"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ShipmentFormValues, SubmitResult } from "@/components/shipments/shipment-form-values";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { bookShipment, createShipment, shipmentInputSchema, updateShipment } from "@/server/shipments/create";

function toInput(v: ShipmentFormValues, mode: "book" | "track" | "draft") {
  return {
    ...v,
    mode,
    courier_id: v.courier_id || null,
    awb: v.awb.replace(/\s+/g, "") || null,
    items: v.items.filter((i) => i.sku.trim() || i.name.trim()),
  };
}

function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.path[0] === "items" && issue.path.length > 1 ? `Product line ${Number(issue.path[1]) + 1}: ${issue.message}` : issue.message;
  }
  return out;
}

async function writer() {
  try {
    return await requirePermission("shipments.write");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

export async function createShipmentAction(values: ShipmentFormValues): Promise<SubmitResult> {
  const user = await writer();
  if (!user) return { ok: false, message: "You don't have permission to create shipments." };
  const parsed = shipmentInputSchema.safeParse(toInput(values, values.mode));
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ok: false, message: `Please fix: ${Object.values(errors)[0]}`, fieldErrors: errors };
  }
  try {
    const db = await supabaseServer();
    const outcome = await createShipment(db, supabaseAdmin(), parsed.data, user.id);
    await audit(supabaseAdmin(), { actorId: user.id, action: `shipment.create.${parsed.data.mode}`, entity: "shipments", entityId: outcome.id, meta: { booked: outcome.booked, awb: outcome.awb } });
    revalidatePath("/shipments");
    const message = outcome.warning ?? (outcome.booked ? `Booked with the courier: AWB ${outcome.awb}${outcome.labelStored ? ", label saved" : ""}.` : outcome.tracked ? "Shipment created and tracking fetched." : "Shipment saved.");
    return { ok: true, id: outcome.id, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Saving failed." };
  }
}

export async function updateShipmentAction(id: string, values: ShipmentFormValues): Promise<SubmitResult> {
  const user = await writer();
  if (!user) return { ok: false, message: "You don't have permission to edit shipments." };
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Invalid shipment." };
  const db = await supabaseServer();
  const { data: current } = await db.from("shipments").select("booked_via_api, awb").eq("id", id).maybeSingle();
  if (!current) return { ok: false, message: "Shipment not found." };
  const parsed = shipmentInputSchema.safeParse(toInput(values, values.awb.trim() ? "track" : "draft"));
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ok: false, message: `Please fix: ${Object.values(errors)[0]}`, fieldErrors: errors };
  }
  try {
    await updateShipment(db, id, parsed.data, { awbLocked: current.booked_via_api });
    revalidatePath(`/shipments/${id}`);
    revalidatePath("/shipments");
    return { ok: true, id, message: "Changes saved." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Saving failed." };
  }
}

export async function bookShipmentAction(id: string): Promise<{ ok: boolean; message: string }> {
  const user = await writer();
  if (!user) return { ok: false, message: "You don't have permission to book shipments." };
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Invalid shipment." };
  const result = await bookShipment(supabaseAdmin(), id);
  await audit(supabaseAdmin(), { actorId: user.id, action: "shipment.book", entity: "shipments", entityId: id, meta: { booked: result.booked, awb: result.awb } });
  revalidatePath(`/shipments/${id}`);
  if (!result.booked) return { ok: false, message: result.warning ?? "Booking failed." };
  return { ok: true, message: result.warning ?? `Booked: AWB ${result.awb}.` };
}
