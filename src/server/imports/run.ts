// Not marked server-only: used by the import cron, "Import now" and scripts (system client).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { findCourierDefinition } from "@/lib/couriers/registry";
import { getCourierEnvStatus } from "@/lib/couriers/env";
import { recordSyncRun } from "@/server/couriers/sync";
import { DemoShipmentError, refreshShipmentTracking } from "@/server/tracking/ingest";
import { importShipway } from "./shipway-orders";
import { processEkartWebhooks } from "./webhook-discovery";

type Db = SupabaseClient<Database>;

/** How each courier's shipments reach the app (shown on the Couriers page). */
export const IMPORT_METHODS: Record<string, { method: string; summary: string; detail: string }> = {
  shipway: {
    method: "Account listing (automatic)",
    summary: "Every order in your Shipway account is imported automatically: the last 90 days on the first run, then new orders every 15 minutes.",
    detail:
      "Uses Shipway's order listing (GET /api/getorders by date, 100 per page). Orders carried by Delhivery or Ekart are tracked through that carrier's API and linked to Shipway; others are tracked through Shipway.",
  },
  ekart: {
    method: "Webhooks (automatic, real time)",
    summary: "Ekart pushes every new shipment and status update; each one is confirmed through Ekart's own API before it's imported.",
    detail:
      "Ekart's API has no listing of past shipments, so shipments created before the webhook was switched on come in through a report upload, a pasted AWB list or Shipway. Topics: shipment_created, shipment_recreated, track_updated.",
  },
  delhivery: {
    method: "Report upload / AWB list (+ push webhook once enabled)",
    summary: "Delhivery's API can't list shipments. Upload your Delhivery One shipment report (one click after the first mapping) or paste AWBs; parcels booked through Shipway arrive automatically.",
    detail:
      "Delhivery offers push webhooks for every status update, set up by its integration team (lastmile-integration@delhivery.com) with the header Authorization: Bearer <DELHIVERY_WEBHOOK_SECRET>. Once enabled, new shipments are imported from the pushes automatically.",
  },
};

export interface CourierImportResult {
  courier: string;
  method: string;
  imported: number;
  updated: number;
  tracked: number;
  errors: string[];
  details: Record<string, unknown>;
}

/** Fetch tracking for newly imported shipments right away (full history), within the budget. */
async function trackNew(db: Db, created: { id: string; awb: string | null }[], deadline: number): Promise<number> {
  let tracked = 0;
  const queue = created.filter((c) => c.awb);
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      if (Date.now() > deadline) return; // the next scheduled poll picks the rest up (next_poll_at = now)
      try {
        await refreshShipmentTracking(db, s.id);
        tracked++;
      } catch (e) {
        if (!(e instanceof DemoShipmentError)) {
          /* recorded on the shipment (poll_error_count) and the courier's last error */
        }
      }
    }
  };
  await Promise.all([worker(), worker()]);
  return tracked;
}

export async function importCourier(db: Db, courierId: string, opts: { budgetMs?: number; kind?: "IMPORT" | "MANUAL" } = {}): Promise<CourierImportResult> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 40_000;
  const { data: c } = await db.from("couriers").select("id, code, adapter_key, is_enabled").eq("id", courierId).maybeSingle();
  if (!c) throw new Error("Courier not found");
  const res: CourierImportResult = { courier: c.code, method: IMPORT_METHODS[c.adapter_key]?.method ?? "Tracking by AWB", imported: 0, updated: 0, tracked: 0, errors: [], details: {} };
  const def = findCourierDefinition(c.adapter_key);
  if (!c.is_enabled || !def || !getCourierEnvStatus(def).configured) {
    res.errors.push(!c.is_enabled ? "Courier is switched off" : "Courier is not configured (environment variables missing)");
    await recordSyncRun(db, c.id, "IMPORT", { ok: false, error: res.errors[0], startedAt: new Date(started) });
    return res;
  }

  let created: { id: string; awb: string | null }[] = [];
  try {
    if (c.adapter_key === "shipway") {
      const r = await importShipway(db, { budgetMs: budget * 0.65 });
      res.imported += r.imported;
      res.updated += r.updated;
      res.errors.push(...r.errors.slice(0, 10));
      created = r.createdIds;
      res.details = { pages: r.pages, seen: r.seen, unchanged: r.unchanged, skipped: r.skipped, backfillDone: r.backfillDone, backfillCursor: r.backfillCursor };
    } else if (c.adapter_key === "ekart") {
      const r = await processEkartWebhooks(db, { budgetMs: budget * 0.65 });
      res.imported += r.imported;
      res.updated += r.updated;
      res.errors.push(...r.errors.slice(0, 10));
      created = r.createdIds;
      res.details = { webhookEvents: r.events, ignored: r.ignored };
    } else {
      res.details = { note: "No account listing API: shipments arrive by webhook, report upload or AWB list." };
    }
  } catch (e) {
    res.errors.push(e instanceof Error ? e.message : String(e));
  }
  res.tracked = await trackNew(db, created, started + budget);

  const { data: run } = await db
    .from("sync_runs")
    .insert({
      courier_id: c.id,
      kind: opts.kind === "MANUAL" ? "MANUAL" : "IMPORT",
      started_at: new Date(started).toISOString(),
      finished_at: new Date().toISOString(),
      ok: res.errors.length === 0,
      processed: res.imported + res.updated,
      failed: res.errors.length,
      imported: res.imported,
      updated: res.updated,
      error: res.errors[0]?.slice(0, 500) ?? null,
      details: { ...res.details, tracked: res.tracked, errors: res.errors.slice(0, 10) } as Json,
    })
    .select("id")
    .single();
  void run;
  const now = new Date().toISOString();
  await db.from("couriers").update(res.errors.length ? { last_sync_at: now } : { last_sync_at: now, last_success_at: now }).eq("id", c.id);
  return res;
}

/** The scheduled import: every enabled courier that can import automatically, within ~45 s. */
export async function importAll(db: Db, opts: { budgetMs?: number } = {}): Promise<CourierImportResult[]> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 45_000;
  const { data: couriers } = await db.from("couriers").select("id, adapter_key, is_enabled").eq("is_enabled", true).in("adapter_key", ["shipway", "ekart"]);
  const order = ["shipway", "ekart"];
  const list = (couriers ?? []).filter((c) => findCourierDefinition(c.adapter_key) && getCourierEnvStatus(findCourierDefinition(c.adapter_key)!).configured).sort((a, b) => order.indexOf(a.adapter_key) - order.indexOf(b.adapter_key));
  const out: CourierImportResult[] = [];
  for (const [i, c] of list.entries()) {
    const left = budget - (Date.now() - started);
    if (left < 5_000) break;
    out.push(await importCourier(db, c.id, { budgetMs: left / (list.length - i) }));
  }
  return out;
}
