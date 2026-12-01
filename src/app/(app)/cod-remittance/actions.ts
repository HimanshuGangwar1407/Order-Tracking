"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import type { Json } from "@/lib/supabase/database.types";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { guessBankMapping, matchBank, parseBankStatement, BANK_FIELDS, type BankMapping } from "@/server/remittance/bank";
import { reconcileCod } from "@/server/remittance/reconcile";
import { guessRemittanceMapping, parseRemittanceReport, REMITTANCE_FIELDS, type RemittanceMapping } from "@/server/remittance/report";
import { redateExpected, saveRemittances } from "@/server/remittance/save";
import { readSpreadsheet } from "@/server/shipments/import";

const MAX_BYTES = 8 * 1024 * 1024;

async function reconciler() {
  try {
    return await requirePermission("cod.reconcile");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}
const NO_PERMISSION = "You don't have permission to reconcile COD.";

function revalidate() {
  revalidatePath("/cod-remittance");
  revalidatePath("/dashboard");
  revalidatePath("/exceptions");
}

async function loadFile(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose the CSV or Excel (.xlsx) file.");
  if (file.size > MAX_BYTES) throw new Error("The file is larger than 8 MB: export a shorter period, or split it.");
  return readSpreadsheet(file.name, await file.arrayBuffer());
}

async function courierOf(id: string) {
  if (!z.uuid().safeParse(id).success) throw new Error("Choose the courier this report is from.");
  const { data } = await supabaseAdmin().from("couriers").select("id, code, name, settings").eq("id", id).maybeSingle();
  if (!data) throw new Error("Courier not found.");
  return data;
}
const settingsOf = (c: { settings: unknown }) => (c.settings ?? {}) as Record<string, unknown>;

// ------------------------------------------------------------------ remittance report upload

export interface RemittancePreview {
  ok: boolean;
  message?: string;
  headers?: string[];
  sample?: string[][];
  mapping?: RemittanceMapping;
  usedSaved?: boolean;
  rows?: number;
  remittances?: { ref: string; utr: string | null; date: string | null; status: string; gross: number; deductions: number; net: number; shipments: number }[];
  totals?: { gross: number; deductions: number; net: number; shipments: number };
  problems?: string[];
  warnings?: string[];
}

export async function previewRemittanceAction(courierId: string, form: FormData): Promise<RemittancePreview> {
  if (!(await reconciler())) return { ok: false, message: NO_PERMISSION };
  try {
    const courier = await courierOf(courierId);
    const table = await loadFile(form);
    if (!table.length) return { ok: false, message: "The file is empty." };
    const saved = (settingsOf(courier).remittance_mapping as RemittanceMapping | undefined) ?? null;
    const override = form.get("mapping");
    const mapping = override ? (JSON.parse(String(override)) as RemittanceMapping) : guessRemittanceMapping(table[0]!, saved);
    const parsed = parseRemittanceReport(table, mapping);
    const sum = (f: (r: (typeof parsed.remittances)[number]) => number) => Math.round(parsed.remittances.reduce((n, r) => n + f(r), 0) * 100) / 100;
    return {
      ok: true,
      headers: table[0]!,
      sample: table.slice(1, 6),
      mapping,
      usedSaved: Boolean(saved && !override),
      rows: parsed.rows,
      remittances: parsed.remittances.slice(0, 50).map((r) => ({ ref: r.ref, utr: r.utr, date: r.remittedOn, status: r.status, gross: r.gross, deductions: r.totalDeductions, net: r.net, shipments: r.items.length })),
      totals: { gross: sum((r) => r.gross), deductions: sum((r) => r.totalDeductions), net: sum((r) => r.net), shipments: parsed.remittances.reduce((n, r) => n + r.items.length, 0) },
      problems: parsed.problems,
      warnings: parsed.remittances.flatMap((r) => r.warnings).slice(0, 20),
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Reading the file failed." };
  }
}

const remittanceMappingSchema = z
  .record(z.enum(["totals_repeated", ...REMITTANCE_FIELDS.map((f) => f.key)] as [string, ...string[]]), z.union([z.string().max(200), z.boolean()]).nullable())
  .transform((m) => m as RemittanceMapping);

export async function importRemittanceAction(courierId: string, form: FormData): Promise<ActionResult & { details?: string[] }> {
  const user = await reconciler();
  if (!user) return { ok: false, message: NO_PERMISSION };
  const started = Date.now();
  try {
    const courier = await courierOf(courierId);
    const mapping = remittanceMappingSchema.parse(JSON.parse(String(form.get("mapping") ?? "{}")));
    const table = await loadFile(form);
    const parsed = parseRemittanceReport(table, mapping);
    if (!parsed.remittances.length) return { ok: false, message: parsed.problems[0] ?? "No remittances found in the file." };

    const db = supabaseAdmin();
    // Remember the mapping: the next upload of the same export is one click.
    await db.from("couriers").update({ settings: { ...settingsOf(courier), remittance_mapping: mapping } as NonNullable<Json> }).eq("id", courier.id);
    const res = await saveRemittances(db, courier.id, parsed.remittances, { source: "report", budgetMs: 45_000 });
    const touched = await db.from("cod_records").select("shipment_id").in("remittance_id", (await db.from("remittances").select("id").eq("courier_id", courier.id).in("remittance_ref", parsed.remittances.map((r) => r.ref))).data?.map((r) => r.id) ?? []);
    const rec = await reconcileCod(db, { shipmentIds: (touched.data ?? []).map((t) => t.shipment_id) });
    await db.from("sync_runs").insert({
      courier_id: courier.id,
      kind: "IMPORT",
      started_at: new Date(started).toISOString(),
      finished_at: new Date().toISOString(),
      ok: res.errors.length === 0,
      processed: res.created + res.updated,
      failed: res.errors.length,
      imported: res.created,
      updated: res.updated,
      error: res.errors[0]?.slice(0, 500) ?? null,
      details: { via: "remittance report", rows: parsed.rows, items: res.items, matched: res.matched, notInApp: res.notInApp, alreadyRemitted: res.alreadyRemitted.length, errors: res.errors.slice(0, 10) } as Json,
    });
    await audit(db, { actorId: user.id, action: "import.remittances", entity: "remittances", meta: { courier: courier.code, created: res.created, updated: res.updated, shipments: res.items } });
    revalidate();
    const details = [
      ...(res.notInApp ? [`${res.notInApp} AWB${res.notInApp === 1 ? " is" : "s are"} not in the app (kept on the remittance so its totals match).`] : []),
      ...res.alreadyRemitted.slice(0, 10).map((a) => `AWB ${a.awb} was already paid in remittance ${a.otherRef}: not counted again (flagged for review).`),
      ...(rec.opened ? [`${rec.opened} COD exception${rec.opened === 1 ? "" : "s"} opened.`] : []),
      ...res.errors.slice(0, 10),
    ];
    return {
      ok: res.created + res.updated > 0,
      message: `${res.created} new remittance${res.created === 1 ? "" : "s"}, ${res.updated} updated · ${res.items} shipment line${res.items === 1 ? "" : "s"}, ${res.matched} matched to shipments in the app.`,
      details,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Import failed." };
  }
}

// ------------------------------------------------------------------ bank statement

export interface BankPreview {
  ok: boolean;
  message?: string;
  headers?: string[];
  mapping?: BankMapping;
  credits?: number;
  matches?: { ref: string; utr: string; date: string | null; amount: number; net: number; differs: boolean }[];
  unmatched?: number;
}

async function bankMatches(table: string[][], mapping: BankMapping) {
  const { lines, problems } = parseBankStatement(table, mapping);
  if (problems.length) throw new Error(problems[0]);
  const { data: rems } = await supabaseAdmin().from("remittances").select("id, remittance_ref, utr, net_amount").eq("is_demo", false).not("utr", "is", null).limit(20000);
  const list = (rems ?? []).map((r) => ({ id: r.id, ref: r.remittance_ref, utr: r.utr, net: Number(r.net_amount) }));
  const res = matchBank(list, lines);
  return { lines, list, res };
}

export async function previewBankAction(form: FormData): Promise<BankPreview> {
  if (!(await reconciler())) return { ok: false, message: NO_PERMISSION };
  try {
    const table = await loadFile(form);
    if (!table.length) return { ok: false, message: "The file is empty." };
    const override = form.get("mapping");
    const mapping = override ? (JSON.parse(String(override)) as BankMapping) : guessBankMapping(table[0]!);
    const { lines, list, res } = await bankMatches(table, mapping);
    const byId = new Map(list.map((r) => [r.id, r]));
    return {
      ok: true,
      headers: table[0]!,
      mapping,
      credits: lines.length,
      matches: res.matches.map((m) => ({ ref: byId.get(m.remittanceId)!.ref, utr: m.utr, date: m.date, amount: m.amount, net: byId.get(m.remittanceId)!.net, differs: m.amountDiffers })),
      unmatched: res.unmatched,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Reading the file failed." };
  }
}

const bankMappingSchema = z.record(z.enum(BANK_FIELDS.map((f) => f.key) as [string, ...string[]]), z.string().max(200).nullable()).transform((m) => m as BankMapping);

export async function applyBankAction(form: FormData): Promise<ActionResult> {
  const user = await reconciler();
  if (!user) return { ok: false, message: NO_PERMISSION };
  try {
    const mapping = bankMappingSchema.parse(JSON.parse(String(form.get("mapping") ?? "{}")));
    const { res } = await bankMatches(await loadFile(form), mapping);
    const db = supabaseAdmin();
    for (const m of res.matches) {
      await db.from("remittances").update({ bank_received_on: m.date, bank_amount: m.amount, bank_reference: m.reference || null }).eq("id", m.remittanceId);
    }
    await audit(db, { actorId: user.id, action: "import.bank_statement", entity: "remittances", meta: { matched: res.matches.length, differs: res.matches.filter((m) => m.amountDiffers).length } });
    revalidate();
    const differs = res.matches.filter((m) => m.amountDiffers).length;
    return { ok: true, message: `${res.matches.length} remittance${res.matches.length === 1 ? "" : "s"} matched to bank credits${differs ? ` (${differs} with a different amount: shown in red)` : ""}; ${res.unmatched} with a UTR not found in this statement.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Matching failed." };
  }
}

// ------------------------------------------------------------------ per courier

/**
 * "Import remittances now" for one courier. None of the couriers has a remittance API, so this
 * updates what can be derived automatically: COD collected from delivery status, expected dates,
 * overdue and reconciliation exceptions. Remittances themselves come from the report upload.
 */
export async function syncCourierCodAction(courierId: string): Promise<ActionResult> {
  const user = await reconciler();
  if (!user) return { ok: false, message: NO_PERMISSION };
  try {
    const courier = await courierOf(courierId);
    const db = supabaseAdmin();
    // COD this account pays: booked through it (aggregator), or carried by it when not booked through an aggregator.
    const { data: ships } = await db
      .from("shipments")
      .select("id")
      .or(`aggregator_courier_id.eq.${courier.id},and(aggregator_courier_id.is.null,courier_id.eq.${courier.id})`)
      .eq("is_demo", false)
      .eq("payment_type", "COD")
      .limit(50_000);
    const rec = await reconcileCod(db, { shipmentIds: (ships ?? []).map((s) => s.id) });
    await audit(db, { actorId: user.id, action: "cod.sync", entity: "couriers", entityId: courier.id, meta: { ...rec } });
    revalidate();
    return {
      ok: true,
      message: `${courier.name}: COD status updated for ${rec.checked} shipment${rec.checked === 1 ? "" : "s"} (${rec.opened} exception${rec.opened === 1 ? "" : "s"} opened, ${rec.autoResolved} resolved). ${courier.name} has no remittance API: upload its remittance report to import remittances.`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Sync failed." };
  }
}

export async function reconcileNowAction(): Promise<ActionResult> {
  const user = await reconciler();
  if (!user) return { ok: false, message: NO_PERMISSION };
  const rec = await reconcileCod(supabaseAdmin());
  revalidate();
  return { ok: true, message: `Checked ${rec.checked} COD shipments: ${rec.opened} exception${rec.opened === 1 ? "" : "s"} opened, ${rec.refreshed} still open, ${rec.autoResolved} resolved.` };
}

export async function setRemittanceDaysAction(courierId: string, days: number | null): Promise<ActionResult> {
  const user = await reconciler();
  if (!user) return { ok: false, message: NO_PERMISSION };
  if (days !== null && (!Number.isInteger(days) || days < 0 || days > 90)) return { ok: false, message: "Enter 0 to 90 days, or leave empty for the default." };
  const courier = await courierOf(courierId);
  const db = supabaseAdmin();
  const settings = { ...settingsOf(courier) };
  if (days === null) delete settings.remittance_days;
  else settings.remittance_days = days;
  await db.from("couriers").update({ settings: settings as NonNullable<Json> }).eq("id", courier.id);
  // Re-date the COD this courier still owes.
  const changed = await redateExpected(db, { courierId: courier.id });
  const cycle = days ?? ((await db.from("app_settings").select("cod_remittance_days").maybeSingle()).data?.cod_remittance_days ?? 7);
  await audit(db, { actorId: user.id, action: "cod.remittance_days", entity: "couriers", entityId: courier.id, meta: { days } });
  revalidate();
  return { ok: true, message: `${courier.name}: remittance expected ${cycle} day${cycle === 1 ? "" : "s"} after delivery (${changed} pending COD re-dated).` };
}

/** Manual COD update (bulk): mark selected records collected, remitted (with the UTR) or disputed. */
export async function bulkCodAction(ids: string[], status: "COLLECTED" | "REMITTED" | "DISPUTED", ref: string): Promise<ActionResult> {
  const user = await reconciler();
  if (!user) return { ok: false, message: NO_PERMISSION };
  const parsed = z.array(z.uuid()).min(1, "Select at least one row.").max(500).safeParse(ids);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  if (status === "REMITTED" && !ref.trim()) return { ok: false, message: "Enter the remittance reference (UTR) to mark them remitted." };
  const db = await supabaseServer();
  const now = new Date().toISOString();
  const { data: rows } = await db.from("cod_records").select("id, amount, collected_at").in("id", parsed.data);
  let done = 0;
  for (const r of rows ?? []) {
    const { error } = await db
      .from("cod_records")
      .update({
        status,
        collected_at: status === "DISPUTED" ? r.collected_at : (r.collected_at ?? now),
        ...(status === "REMITTED" ? { remitted_at: now, remittance_ref: ref.trim().slice(0, 100), utr: ref.trim().slice(0, 100), remitted_amount: r.amount } : {}),
        updated_by: user.id,
      })
      .eq("id", r.id);
    if (!error) done++;
  }
  revalidate();
  return { ok: done > 0, message: `${done} COD record${done === 1 ? "" : "s"} marked ${status.toLowerCase()}.` };
}
