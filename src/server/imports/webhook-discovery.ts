// Not marked server-only: used by the webhook route and the import cron with the system client.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { createConfiguredAdapter } from "@/lib/couriers/registry";
import { CourierError } from "@/lib/couriers/types";
import { ingestTrackingResult, refreshShipmentTracking } from "@/server/tracking/ingest";
import { upsertImported } from "./record";

type Db = SupabaseClient<Database>;

/**
 * Ekart pushes `shipment_created` / `shipment_recreated` / `track_updated` webhooks, but its docs
 * don't say how the HMAC is sent, so a webhook is never trusted on its own. Instead its tracking
 * id is looked up through Ekart's own API with our credentials ("verify by lookup"): only
 * shipments Ekart confirms are in our account are imported or updated, with data from the API.
 */
export interface DiscoveryResult {
  events: number;
  imported: number;
  updated: number;
  ignored: number;
  createdIds: { id: string; awb: string | null }[];
  errors: string[];
}

interface EkartPayload {
  id?: unknown;
  wbn?: unknown;
  orderNumber?: unknown;
  channelId?: unknown;
  vendor?: unknown;
}

/** Tracking ids (and order numbers) in an Ekart webhook body. Pure: unit-tested. */
export function ekartWebhookRefs(payload: unknown): { trackingId: string; orderNo: string | null }[] {
  const list = Array.isArray(payload) ? payload : [payload];
  const out: { trackingId: string; orderNo: string | null }[] = [];
  for (const p of list as EkartPayload[]) {
    if (!p || typeof p !== "object") continue;
    const id = typeof p.id === "string" ? p.id.trim() : "";
    if (!/^[A-Za-z0-9-]{6,40}$/.test(id)) continue;
    out.push({ trackingId: id, orderNo: typeof p.orderNumber === "string" && p.orderNumber.trim() ? p.orderNumber.trim() : null });
  }
  return out;
}

export async function processEkartWebhooks(db: Db, opts: { eventIds?: string[]; budgetMs?: number } = {}): Promise<DiscoveryResult> {
  const started = Date.now();
  const out: DiscoveryResult = { events: 0, imported: 0, updated: 0, ignored: 0, createdIds: [], errors: [] };
  const { data: courier } = await db.from("couriers").select("id, adapter_key, settings, is_enabled").eq("adapter_key", "ekart").limit(1).maybeSingle();
  if (!courier?.is_enabled) return out;
  let adapter;
  try {
    adapter = createConfiguredAdapter("ekart", (courier.settings ?? {}) as Record<string, unknown>);
  } catch {
    return out; // not configured: leave events for later
  }
  let q = db.from("webhook_events").select("id, payload").eq("courier_code", "ekart").is("processed_at", null).order("received_at").limit(100);
  if (opts.eventIds?.length) q = q.in("id", opts.eventIds);
  const { data: events } = await q;

  for (const ev of events ?? []) {
    if (Date.now() - started > (opts.budgetMs ?? 20_000)) break;
    out.events++;
    let applied = 0;
    const problems: string[] = [];
    for (const ref of ekartWebhookRefs(ev.payload)) {
      try {
        const { data: known } = await db.from("shipments").select("id").ilike("awb", ref.trackingId).eq("is_demo", false).limit(1).maybeSingle();
        if (known) {
          await refreshShipmentTracking(db, known.id); // fetched from Ekart's API: trusted
          out.updated++;
          applied++;
          continue;
        }
        const tracking = await adapter.getTracking({ awb: ref.trackingId }); // confirms it's ours
        const raw = tracking.raw as { order_number?: string | null } | null;
        const r = await upsertImported(db, { awb: ref.trackingId, orderNo: ref.orderNo ?? raw?.order_number ?? ref.trackingId, edd: tracking.edd ?? null, raw: { webhook: ev.payload, tracking: tracking.raw } }, { source: "ekart", courierId: courier.id });
        if (!r) continue;
        const { data: s } = await db.from("shipments").select("id, current_status, current_status_at, edd, awb, dispatched_at, ship_to_city, ship_to_country, is_delayed, attempt_count").eq("id", r.id).single();
        if (s) await ingestTrackingResult(db, s, "ekart", tracking, "WEBHOOK");
        if (r.created) {
          out.imported++;
          out.createdIds.push({ id: r.id, awb: r.awb });
        } else out.updated++;
        applied++;
      } catch (e) {
        if (e instanceof CourierError && e.options.status === 404) {
          out.ignored++;
          problems.push(`${ref.trackingId}: not found in this Ekart account (ignored)`);
        } else {
          problems.push(`${ref.trackingId}: ${e instanceof Error ? e.message : String(e)}`);
          out.errors.push(problems.at(-1)!);
        }
      }
    }
    await db
      .from("webhook_events")
      .update({ processed_at: new Date().toISOString(), updates_applied: applied, error: problems.length ? problems.join("; ").slice(0, 500) : null })
      .eq("id", ev.id);
  }
  return out;
}
