import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { locateText } from "@/lib/geo/places";
import type { NormalizedStatus } from "@/lib/couriers/types";

/**
 * Data for the public tracking page. Read with the secret key (no login), so this returns ONLY
 * what a customer may see: status, timeline (date, city-level place, normalised description),
 * expected delivery and courier name. Never names, phones, addresses, notes or raw payloads.
 */
export interface PublicTracking {
  awb: string | null;
  orderNo: string;
  courier: string | null;
  status: NormalizedStatus;
  statusAt: string;
  edd: string | null;
  deliveredAt: string | null;
  isDelayed: boolean;
  destination: string | null;
  events: { at: string; status: NormalizedStatus | null; text: string; place: string | null }[];
}

const TOKEN = /^[0-9a-f]{32}$/i;
const AWB = /^[A-Za-z0-9-]{4,40}$/;

/** Courier hub names like "Delhi_Airport_GW (Delhi)" become "Delhi" where the city is known. */
function place(location: string | null): string | null {
  if (!location) return null;
  return locateText(location)?.city ?? location.replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

export async function getPublicTracking(id: string): Promise<PublicTracking | null> {
  const value = decodeURIComponent(id).trim();
  if (!TOKEN.test(value) && !AWB.test(value)) return null;
  const db = supabaseAdmin();
  const columns = "id, awb, order_no, current_status, current_status_at, edd, delivered_at, is_delayed, ship_to_city, ship_to_country, courier:couriers(name)";
  // Share links use the unguessable public token; customers may also type their AWB.
  let { data: s } = await db.from("shipments").select(columns).eq("public_token", value.toLowerCase()).maybeSingle();
  if (!s && AWB.test(value)) {
    const { data } = await db.from("shipments").select(columns).ilike("awb", value).limit(2);
    s = data && data.length === 1 ? data[0]! : null;
  }
  if (!s) return null;
  const { data: events } = await db
    .from("tracking_events")
    .select("occurred_at, status, description, raw_status, location")
    .eq("shipment_id", s.id)
    .not("status", "is", null)
    .order("occurred_at", { ascending: false })
    .limit(100);
  return {
    awb: s.awb,
    orderNo: s.order_no,
    courier: s.courier?.name ?? null,
    status: s.current_status,
    statusAt: s.current_status_at,
    edd: s.edd,
    deliveredAt: s.delivered_at,
    isDelayed: s.is_delayed,
    destination: s.ship_to_city ? `${s.ship_to_city}${s.ship_to_country !== "IN" ? `, ${s.ship_to_country}` : ""}` : null,
    events: (events ?? []).map((e) => ({ at: e.occurred_at, status: e.status, text: e.description ?? e.raw_status, place: place(e.location) })),
  };
}
