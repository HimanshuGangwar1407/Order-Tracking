// Not marked server-only: used by ingest (also from scripts) and the send-notifications cron.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { STATUS_META } from "@/lib/status";
import type { NormalizedStatus } from "@/lib/couriers/types";
import { getProviders, renderTemplate, type Channel } from "./providers";

type Db = SupabaseClient<Database>;

export const NOTIFY_EVENTS = ["DISPATCHED", "OUT_FOR_DELIVERY", "DELIVERED", "DELAYED", "FAILED_ATTEMPT", "RTO"] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];
export const EVENT_LABELS: Record<NotifyEvent, string> = {
  DISPATCHED: "Dispatched",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  DELAYED: "Delayed",
  FAILED_ATTEMPT: "Failed delivery attempt",
  RTO: "Returning to origin (RTO)",
};

const PRE_PICKUP = new Set(["CREATED", "PICKUP_SCHEDULED", "ON_HOLD"]);

/** Which customer-facing events a status change means (pure: unit-tested). */
export function eventsForChange(prev: { status: string; delayed: boolean; attempts: number }, next: { status: string; delayed: boolean; attempts: number }): NotifyEvent[] {
  const out: NotifyEvent[] = [];
  if (PRE_PICKUP.has(prev.status) && ["PICKED_UP", "IN_TRANSIT", "AT_HUB"].includes(next.status)) out.push("DISPATCHED");
  if (next.status !== prev.status) {
    if (next.status === "OUT_FOR_DELIVERY") out.push("OUT_FOR_DELIVERY");
    if (next.status === "DELIVERED") out.push("DELIVERED");
    if (next.status === "RTO_INITIATED") out.push("RTO");
  }
  if (next.status === "DELIVERY_FAILED" && (prev.status !== "DELIVERY_FAILED" || next.attempts > prev.attempts)) out.push("FAILED_ATTEMPT");
  if ((next.delayed || next.status === "DELAYED") && !(prev.delayed || prev.status === "DELAYED") && next.status !== "DELIVERED") out.push("DELAYED");
  return out;
}

interface ShipmentForNotify {
  id: string;
  is_demo: boolean;
  awb: string | null;
  order_no: string;
  ship_to_name: string | null;
  ship_to_email: string | null;
  ship_to_phone: string | null;
  current_status: string;
  last_location: string | null;
  edd: string | null;
  attempt_count: number;
  public_token: string;
  courier: { name: string } | null;
}

/** Queue messages for the enabled rules of these events (rendered now, sent by the cron). */
export async function queueNotifications(db: Db, shipmentId: string, events: NotifyEvent[]): Promise<number> {
  if (!events.length) return 0;
  const [{ data: s }, { data: rules }, { data: templates }, { data: settings }] = await Promise.all([
    db
      .from("shipments")
      .select("id, is_demo, awb, order_no, ship_to_name, ship_to_email, ship_to_phone, current_status, last_location, edd, attempt_count, public_token, courier:couriers(name)")
      .eq("id", shipmentId)
      .maybeSingle(),
    db.from("notification_rules").select("event, channel, audience, internal_recipients").eq("is_enabled", true).in("event", events),
    db.from("notification_templates").select("event, channel, subject, body, is_active").in("event", events),
    db.from("app_settings").select("company_name").maybeSingle(),
  ]);
  const shipment = s as ShipmentForNotify | null;
  if (!shipment || shipment.is_demo || !rules?.length) return 0;
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");
  const values = {
    customer_name: shipment.ship_to_name ?? "there",
    order_no: shipment.order_no,
    awb: shipment.awb ?? "",
    courier: shipment.courier?.name ?? "the courier",
    status: STATUS_META[shipment.current_status as NormalizedStatus]?.label ?? shipment.current_status,
    edd: shipment.edd ?? "to be confirmed",
    location: shipment.last_location ?? "",
    tracking_url: `${appUrl}/track/${shipment.public_token}`,
    company_name: settings?.company_name ?? "",
  };
  const rows: Database["public"]["Tables"]["notification_outbox"]["Insert"][] = [];
  for (const rule of rules) {
    const tpl = templates?.find((t) => t.event === rule.event && t.channel === rule.channel && t.is_active);
    if (!tpl) continue;
    const recipients =
      rule.audience === "CUSTOMER" ? [rule.channel === "EMAIL" ? shipment.ship_to_email : shipment.ship_to_phone] : rule.internal_recipients;
    for (const to of recipients) {
      const suffix = rule.event === "FAILED_ATTEMPT" ? `|${shipment.attempt_count}` : "";
      const base = {
        shipment_id: shipment.id,
        event: rule.event,
        channel: rule.channel,
        audience: rule.audience,
        subject: tpl.subject ? renderTemplate(tpl.subject, values) : null,
        body: renderTemplate(tpl.body, values),
      };
      if (!to) {
        rows.push({ ...base, recipient: "—", status: "SKIPPED", error: `No ${rule.channel === "EMAIL" ? "email address" : "phone number"} on the shipment`, dedupe_key: `${shipment.id}|${rule.event}|${rule.channel}|${rule.audience}|none${suffix}` });
      } else {
        rows.push({ ...base, recipient: to, dedupe_key: `${shipment.id}|${rule.event}|${rule.channel}|${rule.audience}|${to.toLowerCase()}${suffix}` });
      }
    }
  }
  if (!rows.length) return 0;
  const { data } = await db.from("notification_outbox").upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("id");
  return data?.length ?? 0;
}

export interface SendSummary {
  picked: number;
  sent: number;
  failed: number;
  skipped: number;
}

/** Send queued messages (cron): not-configured channels are SKIPPED, failures retried 3 times. */
export async function sendQueued(db: Db, opts: { limit?: number; fetch?: typeof fetch } = {}): Promise<SendSummary> {
  const summary: SendSummary = { picked: 0, sent: 0, failed: 0, skipped: 0 };
  const { data: queued } = await db.from("notification_outbox").select("id, channel, recipient, subject, body, attempts").eq("status", "QUEUED").order("created_at").limit(opts.limit ?? 100);
  const providers = getProviders(process.env, opts.fetch);
  for (const m of queued ?? []) {
    summary.picked++;
    const provider = providers[m.channel as Channel];
    if (!provider.configured) {
      await db.from("notification_outbox").update({ status: "SKIPPED", provider: provider.name, error: `${provider.name} is not configured` }).eq("id", m.id);
      summary.skipped++;
      continue;
    }
    const r = await provider.send({ to: m.recipient, subject: m.subject, text: m.body });
    const attempts = m.attempts + 1;
    if (r.ok) {
      await db.from("notification_outbox").update({ status: "SENT", provider: provider.name, provider_message_id: r.id ?? null, attempts, sent_at: new Date().toISOString(), error: null }).eq("id", m.id);
      summary.sent++;
    } else {
      await db.from("notification_outbox").update({ status: attempts >= 3 ? "FAILED" : "QUEUED", provider: provider.name, attempts, error: r.error?.slice(0, 500) ?? "failed" }).eq("id", m.id);
      summary.failed++;
    }
  }
  return summary;
}
