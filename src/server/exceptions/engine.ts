// Not marked server-only so scripts/tests can reuse it; callers pass the (system) client.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

type Db = SupabaseClient<Database>;

export const EXCEPTION_TYPES = ["SLA_BREACH", "NO_SCAN", "FAILED_DELIVERY", "ADDRESS_ISSUE", "RTO", "LOST", "DAMAGED", "UNKNOWN_STATUS", "COD_MISMATCH", "COD_NOT_REMITTED", "COD_REMITTED_TWICE"] as const;
/** Raised by the COD reconciliation (src/server/remittance/reconcile.ts), not by the shipment scan. */
export const COD_EXCEPTION_TYPES = ["COD_MISMATCH", "COD_NOT_REMITTED", "COD_REMITTED_TWICE"] as const satisfies readonly ExceptionType[];
export type ExceptionType = (typeof EXCEPTION_TYPES)[number];
export type Priority = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export const TYPE_TITLES: Record<ExceptionType, string> = {
  SLA_BREACH: "Past the expected delivery date",
  NO_SCAN: "No scan for too long",
  FAILED_DELIVERY: "Delivery attempt failed",
  ADDRESS_ISSUE: "Address issue",
  RTO: "Shipment returning to origin (RTO)",
  LOST: "Shipment lost",
  DAMAGED: "Shipment damaged",
  UNKNOWN_STATUS: "Unknown courier status",
  COD_MISMATCH: "COD amount differs from the amount remitted",
  COD_NOT_REMITTED: "Delivered COD not remitted by the expected date",
  COD_REMITTED_TWICE: "COD remitted in more than one remittance",
};
export const TYPE_LABELS: Record<ExceptionType, string> = {
  SLA_BREACH: "SLA breach",
  NO_SCAN: "No scan",
  FAILED_DELIVERY: "Failed delivery / NDR",
  ADDRESS_ISSUE: "Address issue",
  RTO: "RTO",
  LOST: "Lost",
  DAMAGED: "Damaged",
  UNKNOWN_STATUS: "Unknown status",
  COD_MISMATCH: "COD amount mismatch",
  COD_NOT_REMITTED: "COD overdue",
  COD_REMITTED_TWICE: "COD remitted twice",
};
const PRIORITY: Record<ExceptionType, Priority> = {
  SLA_BREACH: "MEDIUM",
  NO_SCAN: "MEDIUM",
  FAILED_DELIVERY: "HIGH",
  ADDRESS_ISSUE: "HIGH",
  RTO: "HIGH",
  LOST: "CRITICAL",
  DAMAGED: "CRITICAL",
  UNKNOWN_STATUS: "LOW",
  COD_MISMATCH: "HIGH",
  COD_NOT_REMITTED: "MEDIUM",
  COD_REMITTED_TWICE: "HIGH",
};
export const EXCEPTION_PRIORITY = PRIORITY;

export interface SlaRule {
  courier_id: string | null;
  country: string | null;
  state: string | null;
  max_transit_days: number;
}

/** Most specific matching rule wins: courier+state > courier > state > country > default. */
export function slaDaysFor(rules: SlaRule[], defaultDays: number, s: { courierId: string | null; state: string | null; country: string }): number {
  let best: { score: number; days: number } = { score: -1, days: defaultDays };
  for (const r of rules) {
    if (r.courier_id && r.courier_id !== s.courierId) continue;
    if (r.country && r.country !== s.country) continue;
    if (r.state && r.state.toLowerCase() !== (s.state ?? "").toLowerCase()) continue;
    const score = (r.courier_id ? 4 : 0) + (r.state ? 2 : 0) + (r.country ? 1 : 0);
    if (score > best.score) best = { score, days: r.max_transit_days };
  }
  return best.days;
}

export interface ScanShipment {
  id: string;
  courier_id: string | null;
  current_status: string;
  dispatched_at: string | null;
  created_at: string;
  last_event_at: string | null;
  edd: string | null;
  is_delayed: boolean;
  ship_to_state: string | null;
  ship_to_country: string;
  /** Latest event text (description / raw status), for address problems. */
  latest_text: string | null;
  unmapped_recent: number;
}

export interface Finding {
  type: ExceptionType;
  details: string;
}

const MOVING = new Set(["PICKED_UP", "IN_TRANSIT", "AT_HUB", "OUT_FOR_DELIVERY", "DELAYED", "ON_HOLD", "DELIVERY_FAILED", "RTO_INITIATED"]);
const DONE = new Set(["DELIVERED", "RTO_DELIVERED", "CANCELLED"]);
const ADDRESS = /address|incomplete|wrong (addr|pin)|pin ?code|not locat|unlocat|consignee shifted|landmark/i;
const H = 3_600_000;

/** What's wrong with one shipment right now (pure: unit-tested). */
export function evaluateShipment(s: ScanShipment, ctx: { now: Date; noScanHours: number; slaDays: number }): Finding[] {
  const out: Finding[] = [];
  const now = ctx.now.getTime();
  const status = s.current_status;
  if (!DONE.has(status) && status !== "LOST") {
    const start = s.dispatched_at ? Date.parse(s.dispatched_at) : null;
    const due = start !== null ? start + ctx.slaDays * 24 * H : s.edd ? Date.parse(`${s.edd}T23:59:59+05:30`) : null;
    if ((due !== null && now > due) || s.is_delayed) {
      const late = due !== null ? Math.max(1, Math.floor((now - due) / (24 * H))) : null;
      out.push({ type: "SLA_BREACH", details: late ? `Not delivered ${late} day${late === 1 ? "" : "s"} after the ${ctx.slaDays}-day SLA.` : "Courier reports the shipment as delayed." });
    }
  }
  if (MOVING.has(status) && s.last_event_at) {
    const quiet = (now - Date.parse(s.last_event_at)) / H;
    if (quiet > ctx.noScanHours) out.push({ type: "NO_SCAN", details: `No new scan for ${Math.round(quiet)} hours (threshold ${ctx.noScanHours}).` });
  }
  if (status === "DELIVERY_FAILED") out.push({ type: "FAILED_DELIVERY", details: s.latest_text ? `Courier: ${s.latest_text}` : "The courier couldn't deliver." });
  if ((status === "DELIVERY_FAILED" || status === "ON_HOLD") && s.latest_text && ADDRESS.test(s.latest_text)) out.push({ type: "ADDRESS_ISSUE", details: `Courier: ${s.latest_text}` });
  if (status === "RTO_INITIATED") out.push({ type: "RTO", details: "The courier is returning the shipment to the origin." });
  if (status === "LOST") out.push({ type: "LOST", details: "The courier reported the shipment as lost." });
  if (status === "DAMAGED") out.push({ type: "DAMAGED", details: "The courier reported the shipment as damaged." });
  if (s.unmapped_recent > 0) out.push({ type: "UNKNOWN_STATUS", details: `${s.unmapped_recent} courier status${s.unmapped_recent === 1 ? "" : "es"} not recognised by the app: check the status map.` });
  return out;
}

/** Open exceptions that can close themselves once the shipment recovers. */
export function autoResolution(type: ExceptionType, status: string, findings: Set<ExceptionType>): string | null {
  if (findings.has(type)) return null;
  if (type === "NO_SCAN") return "New scan received";
  if (type === "SLA_BREACH" || type === "FAILED_DELIVERY" || type === "ADDRESS_ISSUE") {
    if (status === "DELIVERED") return "Delivered";
    if (status === "CANCELLED") return "Shipment cancelled";
    if (type !== "SLA_BREACH" && !["DELIVERY_FAILED", "ON_HOLD"].includes(status)) return "Delivery back on track";
  }
  if (type === "RTO" && status === "RTO_DELIVERED") return "Returned to the warehouse";
  return null;
}

export interface ScanResult {
  checked: number;
  opened: number;
  refreshed: number;
  autoResolved: number;
}

/**
 * Scan active shipments and open / refresh / auto-resolve exceptions. Idempotent: one unresolved
 * exception per shipment and type (unique index), safe to run twice.
 */
export async function scanExceptions(db: Db, opts: { now?: Date; budgetMs?: number } = {}): Promise<ScanResult> {
  const started = Date.now();
  const now = opts.now ?? new Date();
  const result: ScanResult = { checked: 0, opened: 0, refreshed: 0, autoResolved: 0 };
  const [{ data: settings }, { data: rules }] = await Promise.all([
    db.from("app_settings").select("no_scan_hours, default_sla_days").maybeSingle(),
    db.from("sla_rules").select("courier_id, country, state, max_transit_days"),
  ]);
  const noScanHours = settings?.no_scan_hours ?? 48;
  const defaultDays = settings?.default_sla_days ?? 5;
  const since30 = new Date(now.getTime() - 30 * 24 * H).toISOString();

  for (let from = 0; ; from += 500) {
    if (Date.now() - started > (opts.budgetMs ?? 40_000)) break;
    // Active shipments plus ones that finished recently (to auto-resolve their exceptions).
    const { data: rows, error } = await db
      .from("shipments")
      .select("id, courier_id, current_status, dispatched_at, created_at, last_event_at, edd, is_delayed, ship_to_state, ship_to_country, current_status_at")
      .or(`current_status.not.in.(DELIVERED,RTO_DELIVERED,CANCELLED),current_status_at.gte.${since30}`)
      .order("id")
      .range(from, from + 499);
    if (error) throw new Error(`Exception scan: ${error.message}`);
    if (!rows?.length) break;
    const ids = rows.map((r) => r.id);
    const [{ data: events }, { data: open }] = await Promise.all([
      db.from("tracking_events").select("shipment_id, status, description, raw_status, occurred_at").in("shipment_id", ids).gte("occurred_at", since30).order("occurred_at", { ascending: false }),
      db.from("exceptions").select("id, shipment_id, type, is_auto, status").in("shipment_id", ids).neq("status", "RESOLVED"),
    ]);
    const latest = new Map<string, string | null>();
    const unmapped = new Map<string, number>();
    for (const e of events ?? []) {
      if (!latest.has(e.shipment_id)) latest.set(e.shipment_id, e.description ?? e.raw_status);
      if (!e.status) unmapped.set(e.shipment_id, (unmapped.get(e.shipment_id) ?? 0) + 1);
    }
    const openBy = new Map<string, { id: string; type: ExceptionType; is_auto: boolean }[]>();
    for (const x of open ?? []) openBy.set(x.shipment_id, [...(openBy.get(x.shipment_id) ?? []), { id: x.id, type: x.type as ExceptionType, is_auto: x.is_auto }]);

    const inserts: Database["public"]["Tables"]["exceptions"]["Insert"][] = [];
    const refresh: string[] = [];
    for (const s of rows) {
      result.checked++;
      const findings = evaluateShipment(
        { ...s, latest_text: latest.get(s.id) ?? null, unmapped_recent: unmapped.get(s.id) ?? 0 },
        { now, noScanHours, slaDays: slaDaysFor(rules ?? [], defaultDays, { courierId: s.courier_id, state: s.ship_to_state, country: s.ship_to_country }) },
      );
      const types = new Set(findings.map((f) => f.type));
      const existing = openBy.get(s.id) ?? [];
      for (const f of findings) {
        const ex = existing.find((x) => x.type === f.type);
        if (ex) refresh.push(ex.id);
        else inserts.push({ shipment_id: s.id, type: f.type, priority: PRIORITY[f.type], title: TYPE_TITLES[f.type], details: f.details, is_auto: true, opened_at: now.toISOString(), last_detected_at: now.toISOString() });
      }
      for (const ex of existing) {
        if (!ex.is_auto) continue;
        const reason = autoResolution(ex.type, s.current_status, types);
        if (!reason) continue;
        await db.from("exceptions").update({ status: "RESOLVED", resolved_at: now.toISOString(), resolution_reason: `Resolved automatically: ${reason}` }).eq("id", ex.id);
        result.autoResolved++;
      }
    }
    // The "one unresolved per shipment and type" index is partial, which ON CONFLICT can't target:
    // insert one by one; a duplicate (opened concurrently) is simply skipped.
    for (const row of inserts) {
      const { error: oneErr } = await db.from("exceptions").insert(row);
      if (!oneErr) result.opened++;
    }
    if (refresh.length) {
      await db.from("exceptions").update({ last_detected_at: now.toISOString() }).in("id", refresh);
      result.refreshed += refresh.length;
    }
    if (rows.length < 500) break;
  }
  return result;
}
