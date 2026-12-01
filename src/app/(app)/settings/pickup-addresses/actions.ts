"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { courierPickupAddresses, linkPickupAddress, registerPickupAddress } from "@/server/shipping/operations";

async function admin() {
  try {
    return await requirePermission("settings.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}
const NO = "Only administrators can manage pickup addresses.";

const addressSchema = z.object({
  id: z.union([z.literal(""), z.uuid()]).optional(),
  name: z.string().trim().min(1, "Give the address a name").max(80),
  contact_name: z.string().trim().min(1, "Enter a contact person").max(120),
  phone: z
    .string()
    .trim()
    .refine((v) => v.replace(/\D/g, "").length >= 10, "Enter a 10-digit phone number"),
  email: z.union([z.literal(""), z.email("Email is not valid")]).optional(),
  address1: z.string().trim().min(5, "Enter the full address").max(300),
  address2: z.string().trim().max(300).optional(),
  city: z.string().trim().min(1, "Enter the city").max(80),
  state: z.string().trim().min(1, "Enter the state").max(80),
  postal_code: z.string().trim().regex(/^\d{6}$/, "Enter a 6-digit PIN code"),
  gstin: z.union([z.literal(""), z.string().trim().toUpperCase().regex(/^[0-9A-Z]{15}$/, "GSTIN has 15 letters and digits")]).optional(),
  is_default: z.boolean(),
});

export async function saveAddressAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  const parsed = addressSchema.safeParse({ ...Object.fromEntries(form), is_default: form.get("is_default") === "on" });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const { id, ...v } = parsed.data;
  const row = { ...v, email: v.email || null, address2: v.address2 || null, gstin: v.gstin || null };
  const db = await supabaseServer();
  const { count } = await db.from("pickup_addresses").select("id", { count: "exact", head: true }).eq("is_active", true);
  const makeDefault = row.is_default || !count;
  if (makeDefault) await db.from("pickup_addresses").update({ is_default: false }).eq("is_default", true);
  const res = id ? await db.from("pickup_addresses").update({ ...row, is_default: makeDefault }).eq("id", id) : await db.from("pickup_addresses").insert({ ...row, is_default: makeDefault });
  if (res.error) return { ok: false, message: /pickup_addresses_name/.test(res.error.message) ? "There is already a pickup address with that name." : res.error.message };
  revalidatePath("/settings/pickup-addresses");
  revalidatePath("/send");
  return { ok: true, message: id ? "Pickup address saved." : "Pickup address added. Register it with the couriers below." };
}

export async function setDefaultAction(id: string): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: NO };
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Invalid request." };
  const db = await supabaseServer();
  await db.from("pickup_addresses").update({ is_default: false }).eq("is_default", true);
  await db.from("pickup_addresses").update({ is_default: true }).eq("id", id);
  revalidatePath("/settings/pickup-addresses");
  return { ok: true, message: "Default pickup address set." };
}

export async function archiveAddressAction(id: string): Promise<ActionResult> {
  if (!(await admin())) return { ok: false, message: NO };
  if (!z.uuid().safeParse(id).success) return { ok: false, message: "Invalid request." };
  const db = await supabaseServer();
  // Kept (shipments refer to it), just hidden from new bookings.
  await db.from("pickup_addresses").update({ is_active: false, is_default: false }).eq("id", id);
  revalidatePath("/settings/pickup-addresses");
  return { ok: true, message: "Pickup address archived." };
}

export async function registerAction(addressId: string, courierId: string): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  if (!z.uuid().safeParse(addressId).success || !z.uuid().safeParse(courierId).success) return { ok: false, message: "Invalid request." };
  const system = supabaseAdmin();
  const settings = await getAppSettings();
  const res = await registerPickupAddress(system, addressId, courierId, { testMode: settings.testMode, companyName: settings.companyName });
  await audit(system, { actorId: user.id, action: "pickup_address.register", entity: "pickup_addresses", entityId: addressId, meta: { courier: courierId, ok: res.ok, test: settings.testMode } });
  revalidatePath("/settings/pickup-addresses");
  return { ok: res.ok, message: res.message };
}

export async function linkAction(addressId: string, courierId: string, ref: string): Promise<ActionResult> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  if (!z.uuid().safeParse(addressId).success || !z.uuid().safeParse(courierId).success) return { ok: false, message: "Invalid request." };
  const system = supabaseAdmin();
  const res = await linkPickupAddress(system, addressId, courierId, ref);
  await audit(system, { actorId: user.id, action: "pickup_address.link", entity: "pickup_addresses", entityId: addressId, meta: { courier: courierId, ref: ref.slice(0, 120) } });
  revalidatePath("/settings/pickup-addresses");
  return { ok: res.ok, message: res.message };
}

/** Existing pickup locations at the courier (Shipway warehouses), to link one. Read-only. */
export async function courierAddressesAction(courierId: string): Promise<{ ref: string; name: string; postalCode: string }[]> {
  if (!(await admin()) || !z.uuid().safeParse(courierId).success) return [];
  return courierPickupAddresses(supabaseAdmin(), courierId);
}
