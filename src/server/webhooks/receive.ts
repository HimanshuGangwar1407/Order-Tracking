import "server-only";
import { createHash } from "node:crypto";
import type { AdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import type { CarrierAdapter } from "@/lib/couriers/types";
import { ingestTrackingResult } from "@/server/tracking/ingest";
import { upsertImported } from "@/server/imports/record";
import { processEkartWebhooks } from "@/server/imports/webhook-discovery";

/**
 * Courier webhook intake: store → verify → apply.
 *
 * 1. Every request is stored in `webhook_events` first (deduplicated by body), so nothing is
 *    lost and unverified requests can be inspected later.
 * 2. Only requests the adapter verifies (signature/secret) are applied.
 * 3. Updates go through the same ingest path as polling. Processing errors are recorded and
 *    still answered with 200: the courier shouldn't retry forever, and polling catches up.
 */
export interface WebhookResult {
  status: number;
  body: Record<string, unknown>;
}

const DROP_HEADERS = new Set(["cookie", "authorization", "x-cron-secret", "proxy-authorization"]);

export async function receiveWebhook(
  db: AdminClient,
  courierCode: string,
  request: { headers: Headers; rawBody: string; url?: string },
): Promise<WebhookResult> {
  const { data: courier, error: courierError } = await db
    .from("couriers")
    .select("id, code, adapter_key, is_enabled, settings")
    .eq("code", courierCode)
    .maybeSingle();
  if (courierError) throw new Error(`Loading courier failed: ${courierError.message}`);
  if (!courier || !findCourierDefinition(courier.adapter_key)) return { status: 404, body: { error: "unknown courier" } };

  let adapter: CarrierAdapter | null = null;
  try {
    adapter = createConfiguredAdapter(courier.adapter_key, (courier.settings ?? {}) as Record<string, unknown>);
  } catch {
    adapter = null; // not configured: store the request, can't verify it
  }

  let verified = false;
  if (adapter?.verifyWebhook) {
    try {
      verified = await adapter.verifyWebhook(request);
    } catch {
      verified = false;
    }
  }

  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    if (!DROP_HEADERS.has(key.toLowerCase())) headers[key.toLowerCase()] = value;
  });
  let payload: Json | null = null;
  try {
    payload = JSON.parse(request.rawBody) as Json;
  } catch {
    payload = null;
  }
  const dedupeKey = createHash("sha256").update(`${courier.code}\n${request.rawBody}`).digest("hex");

  const { data: stored, error: storeError } = await db
    .from("webhook_events")
    .upsert(
      {
        courier_id: courier.id,
        courier_code: courier.code,
        signature_valid: verified,
        headers,
        raw_body: request.rawBody,
        payload,
        dedupe_key: dedupeKey,
      },
      { onConflict: "dedupe_key", ignoreDuplicates: true },
    )
    .select("id");
  if (storeError) throw new Error(`Storing webhook failed: ${storeError.message}`);
  const eventId = stored?.[0]?.id;
  if (!eventId) return { status: 200, body: { ok: true, duplicate: true } };

  if (!adapter) return { status: 503, body: { error: "courier not configured" } };
  if (!verified) {
    if (!adapter.capabilities.webhooks) {
      if (courier.adapter_key === "ekart" && courier.is_enabled) {
        // Verified by lookup: each tracking id is re-read from Ekart's API (with our credentials)
        // and only what Ekart confirms is imported or updated. See imports/webhook-discovery.ts.
        const r = await processEkartWebhooks(db, { eventIds: [eventId], budgetMs: 15_000 });
        return { status: 202, body: { ok: true, imported: r.imported, updated: r.updated, note: "verified through Ekart's API" } };
      }
      // Verification for this courier isn't implemented yet (its docs don't say how). Accept and
      // store, never apply: rejecting would make the courier retry or disable the webhook, and the
      // stored requests show how they're signed. Polling keeps tracking current meanwhile.
      await markEvent(db, eventId, 0, "not applied: webhook verification not implemented for this courier");
      return { status: 202, body: { ok: true, applied: 0, note: "stored; verification pending" } };
    }
    return { status: 401, body: { error: "signature not verified" } };
  }
  if (!courier.is_enabled) {
    await markEvent(db, eventId, 0, "courier disabled: not applied");
    return { status: 202, body: { ok: true, applied: 0, note: "courier disabled" } };
  }

  let applied = 0;
  let problem: string | null = null;
  try {
    const updates = adapter.parseWebhook ? await adapter.parseWebhook(request) : [];
    for (const update of updates) {
      const columns = "id, current_status, current_status_at, edd, awb, dispatched_at, ship_to_city, ship_to_country, is_delayed, attempt_count";
      // Same AWB under any courier (e.g. a Shipway-booked Delhivery parcel) is the same shipment.
      let { data: shipment } = await db.from("shipments").select(columns).ilike("awb", update.awb).eq("is_demo", false).limit(1).maybeSingle();
      if (!shipment) {
        // A verified webhook for a shipment we don't have yet: import it (new shipment discovery).
        const created = await upsertImported(db, { awb: update.awb, orderNo: update.orderNo ?? update.awb, raw: { webhook: update } }, { source: courier.adapter_key as "delhivery" | "shipway", courierId: courier.id });
        if (!created) continue;
        ({ data: shipment } = await db.from("shipments").select(columns).eq("id", created.id).maybeSingle());
        if (!shipment) continue;
      }
      await ingestTrackingResult(db, shipment, courier.adapter_key, { events: update.events }, "WEBHOOK");
      applied++;
    }
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  await markEvent(db, eventId, applied, problem);
  return { status: 200, body: { ok: problem === null, applied } };
}

async function markEvent(db: AdminClient, id: string, applied: number, error: string | null) {
  await db
    .from("webhook_events")
    .update({ processed_at: new Date().toISOString(), updates_applied: applied, error: error?.slice(0, 500) ?? null })
    .eq("id", id);
}
