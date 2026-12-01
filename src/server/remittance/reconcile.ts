import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { COD_EXCEPTION_TYPES, EXCEPTION_PRIORITY, TYPE_TITLES } from "@/server/exceptions/engine";

type Db = SupabaseClient<Database>;
type CodExceptionType = (typeof COD_EXCEPTION_TYPES)[number];

const DAY = 86_400_000;
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export interface CodState {
  amount: number;
  status: "PENDING" | "COLLECTED" | "REMITTED" | "DISPUTED";
  remittedAmount: number | null;
  expectedOn: string | null; // yyyy-mm-dd
  /** Distinct remittances listing this shipment's AWB. */
  remittanceRefs: string[];
}

export interface CodFinding {
  type: CodExceptionType;
  details: string;
}

/** COD reconciliation for one shipment. Pure: unit-tested. `today` is yyyy-mm-dd (IST). */
export function evaluateCod(c: CodState, today: string): CodFinding[] {
  const out: CodFinding[] = [];
  if (c.status === "REMITTED" && c.remittedAmount !== null && Math.abs(c.remittedAmount - c.amount) > 1) {
    out.push({ type: "COD_MISMATCH", details: `Our COD amount is ${inr(c.amount)}; the courier remitted ${inr(c.remittedAmount)} (difference ${inr(Math.round((c.remittedAmount - c.amount) * 100) / 100)}).` });
  }
  if (c.status === "COLLECTED" && c.expectedOn && c.expectedOn < today) {
    const days = Math.round((Date.parse(today) - Date.parse(c.expectedOn)) / DAY);
    out.push({ type: "COD_NOT_REMITTED", details: `Delivered and collected, but in no remittance: expected by ${c.expectedOn} (${days} day${days === 1 ? "" : "s"} overdue). Amount ${inr(c.amount)}.` });
  }
  if (c.remittanceRefs.length > 1) {
    out.push({ type: "COD_REMITTED_TWICE", details: `This AWB is listed in ${c.remittanceRefs.length} remittances: ${c.remittanceRefs.join(", ")}. It is counted once; check with the courier.` });
  }
  return out;
}

export interface ReconcileResult {
  checked: number;
  opened: number;
  refreshed: number;
  autoResolved: number;
}

const todayIst = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);

/**
 * Raise / refresh / auto-resolve the COD exceptions for every real (non-demo) COD shipment.
 * Idempotent: one open exception per shipment and type (DB unique index). Runs daily (pg_cron
 * `cod-reconcile`), after each remittance upload, and from "Reconcile now".
 */
export async function reconcileCod(db: Db, opts: { now?: Date; shipmentIds?: string[] } = {}): Promise<ReconcileResult> {
  const now = opts.now ?? new Date();
  const today = todayIst(now);
  const result: ReconcileResult = { checked: 0, opened: 0, refreshed: 0, autoResolved: 0 };

  const cods: { shipment_id: string; amount: number; status: CodState["status"]; remitted_amount: number | null; expected_remittance_on: string | null }[] = [];
  for (let from = 0; from < 100_000; from += 1000) {
    let q = db.from("cod_records").select("shipment_id, amount, status, remitted_amount, expected_remittance_on, shipment:shipments!inner(is_demo)").eq("shipment.is_demo", false);
    if (opts.shipmentIds) q = q.in("shipment_id", opts.shipmentIds);
    const { data, error } = await q.order("shipment_id").range(from, from + 999);
    if (error) throw new Error(error.message);
    cods.push(...(data ?? []).map((c) => ({ shipment_id: c.shipment_id, amount: Number(c.amount), status: c.status, remitted_amount: c.remitted_amount === null ? null : Number(c.remitted_amount), expected_remittance_on: c.expected_remittance_on })));
    if (!data || data.length < 1000 || opts.shipmentIds) break;
  }

  // Remittances per shipment (distinct), to find double payments.
  const refsBy = new Map<string, Set<string>>();
  for (let from = 0; from < 200_000; from += 1000) {
    let q = db.from("remittance_items").select("shipment_id, remittance:remittances!inner(remittance_ref, is_demo)").not("shipment_id", "is", null).eq("remittance.is_demo", false);
    if (opts.shipmentIds) q = q.in("shipment_id", opts.shipmentIds);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const it of data ?? []) {
      const set = refsBy.get(it.shipment_id!) ?? new Set<string>();
      set.add(it.remittance.remittance_ref);
      refsBy.set(it.shipment_id!, set);
    }
    if (!data || data.length < 1000) break;
  }

  const findings = new Map<string, CodFinding[]>();
  for (const c of cods) {
    result.checked++;
    const f = evaluateCod({ amount: c.amount, status: c.status, remittedAmount: c.remitted_amount, expectedOn: c.expected_remittance_on, remittanceRefs: [...(refsBy.get(c.shipment_id) ?? [])].sort() }, today);
    if (f.length) findings.set(c.shipment_id, f);
  }

  // Open COD exceptions (to refresh or auto-resolve).
  const open: { id: string; shipment_id: string; type: string; is_auto: boolean }[] = [];
  for (let from = 0; from < 100_000; from += 1000) {
    let q = db.from("exceptions").select("id, shipment_id, type, is_auto").in("type", [...COD_EXCEPTION_TYPES]).neq("status", "RESOLVED");
    if (opts.shipmentIds) q = q.in("shipment_id", opts.shipmentIds);
    const { data } = await q.order("id").range(from, from + 999);
    open.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const openKey = new Map(open.map((o) => [`${o.shipment_id}|${o.type}`, o]));
  const nowIso = now.toISOString();

  const refresh: string[] = [];
  for (const [shipmentId, fs] of findings) {
    for (const f of fs) {
      const ex = openKey.get(`${shipmentId}|${f.type}`);
      if (ex) {
        refresh.push(ex.id);
        await db.from("exceptions").update({ details: f.details, last_detected_at: nowIso }).eq("id", ex.id);
        continue;
      }
      const { error } = await db.from("exceptions").insert({ shipment_id: shipmentId, type: f.type, priority: EXCEPTION_PRIORITY[f.type], title: TYPE_TITLES[f.type], details: f.details, is_auto: true, opened_at: nowIso, last_detected_at: nowIso });
      if (!error) result.opened++;
    }
  }
  result.refreshed = refresh.length;

  for (const ex of open) {
    if (!ex.is_auto) continue;
    const still = findings.get(ex.shipment_id)?.some((f) => f.type === ex.type);
    if (still) continue;
    const reason = ex.type === "COD_NOT_REMITTED" ? "Remitted (or no longer collected)" : ex.type === "COD_MISMATCH" ? "Amounts now match" : "Listed in one remittance only";
    await db.from("exceptions").update({ status: "RESOLVED", resolved_at: nowIso, resolution_reason: `Resolved automatically: ${reason}` }).eq("id", ex.id);
    result.autoResolved++;
  }
  return result;
}
