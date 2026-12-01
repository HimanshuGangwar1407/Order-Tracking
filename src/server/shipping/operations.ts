import "server-only";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { createConfiguredAdapter } from "@/lib/couriers/registry";
import type { PickupAddressInput } from "@/lib/couriers/types";
import { writeAdapter } from "./mode";
import type { PickupAddressRow } from "./book";

type Db = SupabaseClient<Database>;

export interface OpResult {
  ok: boolean;
  message: string;
  ref?: string | null;
  url?: string | null;
}

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Schedule a pickup for booked shipments of one courier from one pickup address. Delhivery and
 * Test-mode shipments (is_test) are simulated / sent to the sandbox, whatever the setting is now.
 * Shipway have a pickup API; Ekart doesn't (it collects booked shipments: the result says so).
 */
export async function schedulePickup(system: Db, shipmentIds: string[], when: { date: string; time: string; closeTime?: string }): Promise<OpResult> {
  const { data: rows } = await system
    .from("shipments")
    .select("id, awb, order_no, payment_type, boxes, is_test, is_demo, booking_quote, pickup_address_id, current_status, courier:couriers(id, name, adapter_key, settings), pickup:pickup_addresses(id, name, registrations)")
    .in("id", shipmentIds.slice(0, 100));
  const list = (rows ?? []).filter((s) => s.awb && s.current_status !== "CANCELLED");
  if (!list.length) return { ok: false, message: "No booked shipments to pick up." };
  const first = list[0]!;
  if (list.some((s) => s.courier?.id !== first.courier?.id || s.pickup_address_id !== first.pickup_address_id)) {
    return { ok: false, message: "Choose shipments of one courier and one pickup address at a time." };
  }
  if (list.some((s) => s.is_test !== first.is_test)) return { ok: false, message: "Don't mix test and real shipments in one pickup." };
  const courier = first.courier!;
  const a = first.pickup as unknown as Pick<PickupAddressRow, "id" | "name" | "registrations"> | null;
  if (!a) return { ok: false, message: "These shipments have no pickup address." };
  const test = Boolean(first.is_test);
  const at = new Date(`${when.date}T${when.time}:00+05:30`).toISOString();
  const mark = async (ref: string | null, status: "REQUESTED" | "FAILED") => {
    await system.from("shipments").update({ pickup_status: status, pickup_ref: ref, pickup_scheduled_at: at }).in("id", list.map((s) => s.id));
  };

  let mode;
  try {
    mode = writeAdapter(courier.adapter_key, (courier.settings ?? {}) as Record<string, unknown>, test);
  } catch (e) {
    return { ok: false, message: err(e) };
  }
  if (mode.kind === "simulated") {
    const ref = `TEST-PU-${randomBytes(3).toString("hex").toUpperCase()}`;
    await mark(ref, "REQUESTED");
    return { ok: true, ref, message: `Test mode: pickup recorded for ${when.date} ${when.time}; nothing was sent to ${courier.name}.` };
  }
  if (!mode.adapter.schedulePickup || !mode.adapter.capabilities.pickup) {
    return { ok: false, message: `${courier.name} has no pickup API: it collects booked shipments from the registered pickup address (or arrange it in the ${courier.name} panel).` };
  }
  const reg = a.registrations?.[courier.adapter_key];
  if (!reg?.ref || (reg.test && !test)) return { ok: false, message: `Pickup address "${a.name}" isn't registered with ${courier.name}.` };
  const quote = (first.booking_quote ?? {}) as { bookingOptions?: Record<string, unknown> };
  try {
    const res = await mode.adapter.schedulePickup({
      date: when.date,
      time: when.time,
      closeTime: when.closeTime,
      packageCount: list.reduce((n, s) => n + (s.boxes ?? 1), 0),
      locationRef: reg.ref,
      paymentType: list.every((s) => s.payment_type === "COD") ? "COD" : "PREPAID",
      awbs: list.map((s) => s.awb!),
      orderNos: list.map((s) => s.order_no),
      bookingOptions: quote.bookingOptions,
    });
    await mark(res.ref, "REQUESTED");
    return { ok: true, ref: res.ref, message: `${courier.name}: ${res.message}` };
  } catch (e) {
    await mark(null, "FAILED");
    return { ok: false, message: `${courier.name} pickup: ${err(e)}` };
  }
}

/** Manifest for booked shipments of one courier (Shipway by order ids, Ekart by AWBs; Delhivery: not needed). */
export async function generateManifest(system: Db, shipmentIds: string[]): Promise<OpResult> {
  const { data: rows } = await system.from("shipments").select("id, awb, order_no, is_test, current_status, courier:couriers(id, name, adapter_key, settings)").in("id", shipmentIds.slice(0, 100));
  const list = (rows ?? []).filter((s) => s.awb && s.current_status !== "CANCELLED");
  if (!list.length) return { ok: false, message: "No booked shipments to manifest." };
  const courier = list[0]!.courier!;
  if (list.some((s) => s.courier?.id !== courier.id)) return { ok: false, message: "A manifest is per courier: choose shipments of one courier." };
  const test = Boolean(list[0]!.is_test);
  let mode;
  try {
    mode = writeAdapter(courier.adapter_key, (courier.settings ?? {}) as Record<string, unknown>, test);
  } catch (e) {
    return { ok: false, message: err(e) };
  }
  if (courier.adapter_key === "delhivery") return { ok: true, message: "Delhivery manifests shipments when they are booked: no separate manifest is needed." };
  if (mode.kind === "simulated") {
    const ref = `TEST-MF-${randomBytes(3).toString("hex").toUpperCase()}`;
    await system.from("shipments").update({ manifest_ref: ref }).in("id", list.map((s) => s.id));
    return { ok: true, ref, message: `Test mode: manifest ${ref} recorded; nothing was sent to ${courier.name}.` };
  }
  if (!mode.adapter.createManifest) return { ok: false, message: `${courier.name} has no manifest API.` };
  try {
    const res = await mode.adapter.createManifest({ awbs: list.map((s) => s.awb!), orderNos: list.map((s) => s.order_no) });
    await system.from("shipments").update({ manifest_ref: res.ref ?? "created" }).in("id", list.map((s) => s.id));
    return { ok: true, ref: res.ref, url: res.url ?? null, message: `${courier.name}: ${res.message}` };
  } catch (e) {
    return { ok: false, message: `${courier.name} manifest: ${err(e)}` };
  }
}

/** Register a pickup address with a courier (test mode: recorded as a test registration only). */
export async function registerPickupAddress(system: Db, addressId: string, courierId: string, ctx: { testMode: boolean; companyName: string }): Promise<OpResult> {
  const [{ data: a }, { data: courier }] = await Promise.all([
    system.from("pickup_addresses").select("*").eq("id", addressId).maybeSingle(),
    system.from("couriers").select("id, name, adapter_key, settings").eq("id", courierId).maybeSingle(),
  ]);
  if (!a || !courier) return { ok: false, message: "Not found." };
  const save = async (ref: string, test: boolean, how: string) => {
    const regs = { ...((a.registrations ?? {}) as Record<string, unknown>), [courier.adapter_key]: { ref, test, how, registered_at: new Date().toISOString() } };
    await system.from("pickup_addresses").update({ registrations: regs as unknown as NonNullable<Json> }).eq("id", a.id);
  };
  const input: PickupAddressInput = { name: a.name, companyName: ctx.companyName, contactName: a.contact_name, phone: a.phone, email: a.email, address1: a.address1, address2: a.address2, city: a.city, state: a.state, postalCode: a.postal_code, country: a.country, gstin: a.gstin };
  let mode;
  try {
    mode = writeAdapter(courier.adapter_key, (courier.settings ?? {}) as Record<string, unknown>, ctx.testMode);
  } catch (e) {
    return { ok: false, message: err(e) };
  }
  if (mode.kind === "simulated") {
    const ref = courier.adapter_key === "shipway" ? `TEST-${randomBytes(2).toString("hex")}` : a.name;
    await save(ref, true, "test");
    return { ok: true, ref, message: `Test mode: recorded as registered with ${courier.name} (nothing sent). Turn test mode off and register again before a real booking.` };
  }
  if (!mode.adapter.registerPickupAddress) return { ok: false, message: `${courier.name} has no API to register addresses.` };
  try {
    const res = await mode.adapter.registerPickupAddress(input);
    await save(res.ref, mode.kind === "sandbox", mode.kind);
    return { ok: true, ref: res.ref, message: `${courier.name}: ${res.message}` };
  } catch (e) {
    return { ok: false, message: `${courier.name}: ${err(e)}` };
  }
}

/**
 * Link a pickup address to one that already exists at the courier (no write at the courier):
 * Shipway warehouse id, Delhivery warehouse name, Ekart address alias.
 */
export async function linkPickupAddress(system: Db, addressId: string, courierId: string, ref: string): Promise<OpResult> {
  const [{ data: a }, { data: courier }] = await Promise.all([system.from("pickup_addresses").select("id, registrations").eq("id", addressId).maybeSingle(), system.from("couriers").select("id, name, adapter_key").eq("id", courierId).maybeSingle()]);
  if (!a || !courier) return { ok: false, message: "Not found." };
  const clean = ref.trim();
  if (!clean || clean.length > 120) return { ok: false, message: "Enter the name or id it has at the courier." };
  const regs = { ...((a.registrations ?? {}) as Record<string, unknown>), [courier.adapter_key]: { ref: clean, test: false, how: "linked", registered_at: new Date().toISOString() } };
  await system.from("pickup_addresses").update({ registrations: regs as unknown as NonNullable<Json> }).eq("id", a.id);
  return { ok: true, ref: clean, message: `Linked to ${courier.name} (${clean}).` };
}

/** Existing pickup locations at a courier, for linking (Shipway lists its warehouses). */
export async function courierPickupAddresses(system: Db, courierId: string) {
  const { data: courier } = await system.from("couriers").select("adapter_key, settings").eq("id", courierId).maybeSingle();
  if (!courier) return [];
  try {
    const adapter = createConfiguredAdapter(courier.adapter_key, (courier.settings ?? {}) as Record<string, unknown>);
    return adapter.listPickupAddresses ? await adapter.listPickupAddresses() : [];
  } catch {
    return [];
  }
}
