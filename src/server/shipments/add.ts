// Not marked server-only so scripts (smoke test) can reuse it; it takes clients, holds no secrets.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { refreshShipmentTracking } from "@/server/tracking/ingest";
import type { BulkRow, CourierOption } from "./bulk";

type Db = SupabaseClient<Database>;

/** Couriers you can add shipments for: enabled, on a real integration (not the simulator). */
export async function listAddableCouriers(db: Db): Promise<CourierOption[]> {
  const { data, error } = await db
    .from("couriers")
    .select("id, code, name, adapter_key")
    .eq("is_enabled", true)
    .neq("adapter_key", "mock")
    .order("name");
  if (error) throw new Error(`Loading couriers failed: ${error.message}`);
  return (data ?? []).map((c) => ({ id: c.id, code: c.code, name: c.name }));
}

/** Which of these (courier, AWB) pairs are already in the app. Keyed "courierId|AWB". */
export async function findExisting(db: Db, rows: Pick<BulkRow, "courierId" | "awb">[]): Promise<Map<string, string>> {
  const awbs = [...new Set(rows.map((r) => r.awb).filter(Boolean))];
  const found = new Map<string, string>();
  for (let i = 0; i < awbs.length; i += 200) {
    const { data, error } = await db.from("shipments").select("id, awb, courier_id").in("awb", awbs.slice(i, i + 200));
    if (error) throw new Error(`Checking existing shipments failed: ${error.message}`);
    for (const s of data ?? []) found.set(`${s.courier_id}|${s.awb}`, s.id);
  }
  return found;
}

export interface AddSummary {
  added: number;
  existing: number;
  tracked: number;
  /** New shipments not tracked yet (time budget): the next scheduled poll picks them up. */
  queued: number;
  trackingErrors: { awb: string; message: string }[];
  firstId: string | null;
}

/**
 * Insert valid rows as shipments (with the user's session client, so RLS applies), skip ones
 * already in the app, then fetch tracking right away for as many as fit in the time budget.
 */
export async function addShipments(
  userDb: Db,
  systemDb: Db,
  rows: BulkRow[],
  userId: string,
  options: { budgetMs?: number; concurrency?: number } = {},
): Promise<AddSummary> {
  const started = Date.now();
  const valid = rows.filter((r) => r.errors.length === 0 && r.courierId);
  const now = new Date().toISOString();
  const inserts = valid.map((r) => ({
    courier_id: r.courierId!,
    awb: r.awb,
    order_no: r.orderNo,
    ship_to_name: r.name,
    ship_to_phone: r.phone,
    ship_to_address1: r.address,
    ship_to_city: r.city,
    ship_to_state: r.state,
    ship_to_postal_code: r.pincode,
    ship_to_country: "IN",
    created_by: userId,
    next_poll_at: now,
    source: "awb_list",
  }));

  const created: { id: string; awb: string | null }[] = [];
  for (let i = 0; i < inserts.length; i += 200) {
    const { data, error } = await userDb
      .from("shipments")
      .upsert(inserts.slice(i, i + 200), { onConflict: "courier_id,awb", ignoreDuplicates: true })
      .select("id, awb");
    if (error) throw new Error(`Saving shipments failed: ${error.message}`);
    created.push(...(data ?? []));
  }

  const summary: AddSummary = {
    added: created.length,
    existing: valid.length - created.length,
    tracked: 0,
    queued: 0,
    trackingErrors: [],
    firstId: created[0]?.id ?? null,
  };

  // Fetch tracking now (system client: it also records courier sync health).
  const budget = options.budgetMs ?? 20_000;
  const queue = [...created];
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      if (Date.now() - started > budget) {
        summary.queued++;
        continue;
      }
      try {
        await refreshShipmentTracking(systemDb, s.id);
        summary.tracked++;
      } catch (e) {
        summary.trackingErrors.push({ awb: s.awb ?? "?", message: e instanceof Error ? e.message : String(e) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 3) }, worker));
  return summary;
}
