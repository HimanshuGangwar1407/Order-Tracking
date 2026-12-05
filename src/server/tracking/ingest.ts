import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/supabase/database.types";
import { createConfiguredAdapter, getMapping } from "@/lib/couriers/registry";
import { CourierError, CourierNotConfigured, type NormalizedStatus, type TrackingResult } from "@/lib/couriers/types";
import { normalizeEvents, type EventSource } from "./normalize";
import { eventsForChange, queueNotifications } from "@/server/notify/queue";
import { deriveShipmentState, nextPollAt, pollRetryAt, type ShipmentState } from "./state";

/**
 * Tracking ingest: the single path by which courier events enter the database, whether they
 * come from webhooks, polling, a manual refresh or the seed script.
 *
 * Takes a secret-key client (system work). Not marked server-only so scripts can reuse it.
 */
type Db = SupabaseClient<Database>;

type ShipmentForIngest = Pick<
  Tables<"shipments">,
  "id" | "current_status" | "current_status_at" | "edd" | "awb" | "dispatched_at" | "ship_to_city" | "ship_to_country"
> &
  Partial<Pick<Tables<"shipments">, "ship_to_name" | "is_delayed" | "attempt_count" | "ship_to_phone" | "ship_to_address1" | "ship_to_state" | "ship_to_postal_code" | "declared_value" | "cod_amount" | "source">>;

/** Polling interval from Settings, cached for 5 minutes per server instance. */
let intervalCache: { minutes: number; until: number } | null = null;
async function pollingInterval(db: Db): Promise<number> {
  if (intervalCache && intervalCache.until > Date.now()) return intervalCache.minutes;
  const { data } = await db.from("app_settings").select("polling_interval_minutes").maybeSingle();
  intervalCache = { minutes: data?.polling_interval_minutes ?? 60, until: Date.now() + 5 * 60_000 };
  return intervalCache.minutes;
}

/** Demo shipments have made-up AWBs: their tracking is never fetched from a real courier. */
export class DemoShipmentError extends Error {
  constructor() {
    super("This is a demo shipment: its tracking is sample data and isn't fetched from the courier.");
    this.name = "DemoShipmentError";
  }
}

export interface IngestOutcome {
  received: number;
  inserted: number;
  unmapped: number;
  previousStatus: NormalizedStatus;
  state: ShipmentState;
}

export async function ingestTrackingResult(
  db: Db,
  shipment: ShipmentForIngest,
  adapterKey: string,
  result: Pick<TrackingResult, "events" | "edd" | "consignee" | "pod">,
  source: EventSource,
  now: Date = new Date(),
): Promise<IngestOutcome> {
  const rows = normalizeEvents(getMapping(adapterKey), result.events, source);

  let inserted = 0;
  if (rows.length > 0) {
    const { data, error } = await db
      .from("tracking_events")
      .upsert(
        rows.map((r) => ({ ...r, shipment_id: shipment.id, raw_payload: r.raw_payload as never })),
        { onConflict: "shipment_id,dedupe_hash", ignoreDuplicates: true },
      )
      .select("id");
    if (error) throw new Error(`Saving tracking events failed: ${error.message}`);
    inserted = data?.length ?? 0;
  }

  const { data: history, error: historyError } = await db
    .from("tracking_events")
    .select("status, occurred_at, location")
    .eq("shipment_id", shipment.id);
  if (historyError) throw new Error(`Loading tracking history failed: ${historyError.message}`);

  const edd = shipment.edd ?? result.edd ?? null;
  const state = deriveShipmentState(
    history ?? [],
    { status: shipment.current_status, statusAt: shipment.current_status_at, edd },
    now,
  );

  // Shipments added from just a tracking ID: take name/city from the courier when it reports them.
  // Only blanks are filled: what a person entered or an import brought is never overwritten.
  const fill: Partial<Pick<Tables<"shipments">, "ship_to_name" | "ship_to_city" | "ship_to_phone" | "ship_to_address1" | "ship_to_state" | "ship_to_postal_code" | "declared_value" | "cod_amount" | "payment_type">> = {};
  const cn = result.consignee;
  if (cn?.name && shipment.ship_to_name === null) fill.ship_to_name = cn.name;
  if (cn?.city && !shipment.ship_to_city) fill.ship_to_city = cn.city;
  if (cn?.phone && !shipment.ship_to_phone) fill.ship_to_phone = cn.phone.replace(/\D/g, "").slice(-10) || null;
  if (cn?.address && !shipment.ship_to_address1) fill.ship_to_address1 = cn.address.slice(0, 500);
  if (cn?.state && !shipment.ship_to_state) fill.ship_to_state = cn.state;
  if (cn?.postalCode && /^[1-9]\d{5}$/.test(cn.postalCode) && !shipment.ship_to_postal_code) fill.ship_to_postal_code = cn.postalCode;
  // Value / COD / payment type: for shipments added from just a tracking ID (no value known yet).
  if (cn && (shipment.declared_value === null || shipment.declared_value === undefined) && ("declared_value" in shipment)) {
    if (cn.invoiceValue !== null && cn.invoiceValue !== undefined) fill.declared_value = cn.invoiceValue;
    // COD needs its amount (shipments_cod_amount check), so COD is only set together with it.
    if (cn.paymentType === "COD" && cn.codAmount) {
      fill.payment_type = "COD";
      fill.cod_amount = cn.codAmount;
    } else if (cn.paymentType === "PREPAID") fill.payment_type = "PREPAID";
  }

  const { error: updateError } = await db
    .from("shipments")
    .update({
      ...state,
      ...fill,
      edd,
      next_poll_at: nextPollAt(state.current_status, state.last_event_at, now, await pollingInterval(db)),
      poll_error_count: 0,
    })
    .eq("id", shipment.id);
  if (updateError) throw new Error(`Updating shipment failed: ${updateError.message}`);

  // Returns: open the return (RTO) record with the courier's latest reason.
  if ((state.current_status === "RTO_INITIATED" || state.current_status === "RTO_DELIVERED") && shipment.current_status !== state.current_status) {
    const reason = [...result.events].reverse().find((e) => e.description || e.rawStatus);
    await db.from("rto_records").upsert(
      { shipment_id: shipment.id, reason_code: "OTHER", reason: (reason?.description ?? reason?.rawStatus ?? null)?.slice(0, 500) ?? null, status: state.current_status === "RTO_DELIVERED" ? "RECEIVED" : "INITIATED", initiated_at: now.toISOString(), received_at: state.current_status === "RTO_DELIVERED" ? state.current_status_at : null },
      { onConflict: "shipment_id", ignoreDuplicates: true },
    );
  }
  // Proof of delivery from the courier's tracking (receiver name), unless one is recorded already.
  if (state.current_status === "DELIVERED" && result.pod?.receiverName) {
    await db.from("proof_of_delivery").upsert({ shipment_id: shipment.id, receiver_name: result.pod.receiverName, delivered_at: state.delivered_at }, { onConflict: "shipment_id", ignoreDuplicates: true });
  }

  // Customer / team notifications for status changes (queued here, sent by the cron).
  const events = eventsForChange(
    { status: shipment.current_status, delayed: shipment.is_delayed ?? false, attempts: shipment.attempt_count ?? 0 },
    { status: state.current_status, delayed: state.is_delayed, attempts: state.attempt_count },
  );
  if (events.length) {
    try {
      await queueNotifications(db, shipment.id, events);
    } catch (e) {
      console.error("[notify] queueing failed:", e instanceof Error ? e.message : e);
    }
  }

  return {
    received: result.events.length,
    inserted,
    unmapped: rows.filter((r) => r.status === null).length,
    previousStatus: shipment.current_status,
    state,
  };
}

/**
 * Ask the shipment's courier for fresh tracking and ingest it (events are stored with source
 * POLL, whether triggered by the scheduler or by a user's "Refresh" click). Records sync health
 * on the courier.
 */
export async function refreshShipmentTracking(db: Db, shipmentId: string, now: Date = new Date()): Promise<IngestOutcome> {
  const { data: shipment, error } = await db
    .from("shipments")
    .select(
      "id, current_status, current_status_at, edd, awb, dispatched_at, ship_to_name, ship_to_city, ship_to_country, ship_to_phone, ship_to_address1, ship_to_state, ship_to_postal_code, declared_value, cod_amount, source, poll_error_count, is_demo, is_delayed, attempt_count, aggregator_courier_id, courier:couriers(id, code, adapter_key, is_enabled, settings)",
    )
    .eq("id", shipmentId)
    .single();
  if (error || !shipment) throw new Error(`Shipment not found: ${error?.message ?? shipmentId}`);
  const courier = shipment.courier;
  if (!courier) throw new Error("Shipment has no courier assigned");
  if (!shipment.awb) throw new Error("Shipment has no AWB yet");
  if (shipment.is_demo) throw new DemoShipmentError();

  // A courier counts as enabled only when switched on AND its env variables are present.
  if (!courier.is_enabled) throw new CourierNotConfigured(courier.code, `Courier "${courier.code}" is disabled`);
  const adapter = createConfiguredAdapter(courier.adapter_key, (courier.settings ?? {}) as Record<string, unknown>);

  try {
    const result = await adapter.getTracking({
      awb: shipment.awb,
      dispatchedAt: shipment.dispatched_at,
      destination: shipment.ship_to_city ? { city: shipment.ship_to_city, country: shipment.ship_to_country } : null,
    });
    const outcome = await ingestTrackingResult(db, shipment, courier.adapter_key, result, "POLL", now);
    await db
      .from("couriers")
      .update({ last_sync_at: now.toISOString(), last_success_at: now.toISOString() })
      .eq("id", courier.id);
    return outcome;
  } catch (err) {
    // Booked through an aggregator (Shipway) but not visible in our own carrier account: track it
    // through the aggregator instead, from now on.
    if (err instanceof CourierError && err.options.status === 404 && shipment.aggregator_courier_id && shipment.aggregator_courier_id !== courier.id) {
      const { data: agg } = await db.from("couriers").select("id, code, adapter_key, is_enabled, settings").eq("id", shipment.aggregator_courier_id).maybeSingle();
      if (agg?.is_enabled) {
        try {
          const aggAdapter = createConfiguredAdapter(agg.adapter_key, (agg.settings ?? {}) as Record<string, unknown>);
          const result = await aggAdapter.getTracking({ awb: shipment.awb });
          await db.from("shipments").update({ courier_id: agg.id }).eq("id", shipment.id);
          const outcome = await ingestTrackingResult(db, shipment, agg.adapter_key, result, "POLL", now);
          await db.from("couriers").update({ last_sync_at: now.toISOString(), last_success_at: now.toISOString() }).eq("id", agg.id);
          return outcome;
        } catch {
          /* fall through to the normal error handling */
        }
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    // "Tracking ID not found" means the courier answered fine: it's this shipment's problem (a
    // typo, or not in the courier's system yet), so don't flag the whole courier as failing.
    const shipmentOnly = err instanceof CourierError && err.options.status === 404;
    await db
      .from("couriers")
      .update(
        shipmentOnly
          ? { last_sync_at: now.toISOString(), last_success_at: now.toISOString() }
          : { last_sync_at: now.toISOString(), last_error: message.slice(0, 500), last_error_at: now.toISOString() },
      )
      .eq("id", courier.id);
    const errors = shipment.poll_error_count + 1;
    await db
      .from("shipments")
      .update({ poll_error_count: errors, next_poll_at: pollRetryAt(errors, now) })
      .eq("id", shipment.id);
    throw err;
  }
}
