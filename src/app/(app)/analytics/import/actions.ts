"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Json } from "@/lib/supabase/database.types";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { CHARGE_FIELDS, guessChargeMapping, parseChargesReport, type ChargeMapping } from "@/server/analytics/charges-report";
import { parseSalesFile } from "@/server/analytics/imports";
import { refreshAnalytics } from "@/server/analytics/load";
import { readSpreadsheet } from "@/server/shipments/import";

async function admin() {
  try {
    return await requirePermission("settings.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}
const NO = "Only administrators can import charges or sales.";

async function table(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose the CSV or Excel file.");
  if (file.size > 8 * 1024 * 1024) throw new Error("The file is larger than 8 MB.");
  return { name: file.name, rows: await readSpreadsheet(file.name, await file.arrayBuffer()) };
}

export interface ChargesPreview {
  ok: boolean;
  message?: string;
  headers?: string[];
  mapping?: ChargeMapping;
  awbs?: number;
  total?: number;
  problems?: string[];
}

export async function previewChargesAction(courierId: string, form: FormData): Promise<ChargesPreview> {
  if (!(await admin())) return { ok: false, message: NO };
  try {
    if (!z.uuid().safeParse(courierId).success) return { ok: false, message: "Choose the courier." };
    const { data: courier } = await supabaseAdmin().from("couriers").select("settings").eq("id", courierId).maybeSingle();
    const t = await table(form);
    if (!t.rows.length) return { ok: false, message: "The file is empty." };
    const override = form.get("mapping");
    const mapping = override ? (JSON.parse(String(override)) as ChargeMapping) : guessChargeMapping(t.rows[0]!, (courier?.settings as { charges_mapping?: ChargeMapping } | null)?.charges_mapping);
    const p = parseChargesReport(t.rows, mapping);
    const total = Math.round(p.rows.reduce((n, r) => n + r.lines.reduce((m, l) => m + l.amount, 0), 0) * 100) / 100;
    return { ok: true, headers: t.rows[0]!, mapping, awbs: p.rows.length, total, problems: p.problems };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Reading the file failed." };
  }
}

const mappingSchema = z.record(z.enum(CHARGE_FIELDS.map((f) => f.key) as [string, ...string[]]), z.string().max(200).nullable()).transform((m) => m as ChargeMapping);

/** Courier charges report → ACTUAL charges per AWB (replaces earlier lines from this report type). */
export async function importChargesAction(courierId: string, form: FormData): Promise<{ ok: boolean; message: string }> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  try {
    if (!z.uuid().safeParse(courierId).success) return { ok: false, message: "Choose the courier." };
    const system = supabaseAdmin();
    const { data: courier } = await system.from("couriers").select("id, name, settings").eq("id", courierId).maybeSingle();
    if (!courier) return { ok: false, message: "Courier not found." };
    const mapping = mappingSchema.parse(JSON.parse(String(form.get("mapping") ?? "{}")));
    const t = await table(form);
    const p = parseChargesReport(t.rows, mapping);
    if (!p.rows.length) return { ok: false, message: p.problems[0] ?? "No charges found." };
    await system.from("couriers").update({ settings: { ...((courier.settings ?? {}) as Record<string, unknown>), charges_mapping: mapping } as NonNullable<Json> }).eq("id", courier.id);

    const byAwb = new Map<string, string>();
    const awbs = p.rows.map((r) => r.awb);
    for (let i = 0; i < awbs.length; i += 200) {
      const chunk = awbs.slice(i, i + 200);
      const { data } = await system.from("shipments").select("id, awb").eq("is_demo", false).in("awb", [...new Set(chunk.flatMap((a) => [a, a.toUpperCase(), a.toLowerCase()]))]);
      for (const s of data ?? []) if (s.awb) byAwb.set(s.awb.toUpperCase(), s.id);
    }
    const lines = p.rows.flatMap((r) => {
      const id = byAwb.get(r.awb.toUpperCase());
      return id ? r.lines.map((l) => ({ shipment_id: id, kind: l.kind, basis: "ACTUAL" as const, amount: l.amount, source: "charges_report", reference: `${courier.name} · ${t.name}`.slice(0, 200) })) : [];
    });
    for (let i = 0; i < lines.length; i += 500) {
      const { error } = await system.from("shipment_charges").upsert(lines.slice(i, i + 500), { onConflict: "shipment_id,kind,basis,source" });
      if (error) return { ok: false, message: error.message };
    }
    await refreshAnalytics(system);
    const matched = p.rows.filter((r) => byAwb.has(r.awb.toUpperCase())).length;
    await audit(system, { actorId: user.id, action: "import.charges", entity: "shipment_charges", meta: { courier: courier.name, awbs: p.rows.length, matched, lines: lines.length } });
    revalidatePath("/analytics");
    return { ok: true, message: `Actual charges saved for ${matched} of ${p.rows.length} AWBs (${lines.length} charge lines)${matched < p.rows.length ? `; ${p.rows.length - matched} AWBs aren't in the app` : ""}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Import failed." };
  }
}

/** Sales from another system (accounting / billing): counted in sales analytics, not shipped. */
export async function importSalesAction(_prev: { ok: boolean; message: string } | null, form: FormData): Promise<{ ok: boolean; message: string }> {
  const user = await admin();
  if (!user) return { ok: false, message: NO };
  try {
    const t = await table(form);
    const p = parseSalesFile(t.rows);
    if (!p.rows.length) return { ok: false, message: p.problems[0] ?? "No sales rows found." };
    const includeGst = form.get("values_include_gst") !== "off";
    const gst = z.coerce.number().min(0).max(100).safeParse(form.get("gst_percent") || "");
    const system = supabaseAdmin();
    const rows = p.rows.map((r) => ({ ...r, values_include_gst: includeGst, gst_percent: gst.success ? gst.data : null, source_file: t.name.slice(0, 200) }));
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await system.from("external_sales").upsert(rows.slice(i, i + 500), { onConflict: "order_no,sku" });
      if (error) return { ok: false, message: error.message };
    }
    await refreshAnalytics(system);
    await audit(system, { actorId: user.id, action: "import.sales", entity: "external_sales", meta: { rows: rows.length, file: t.name.slice(0, 100) } });
    revalidatePath("/analytics");
    return { ok: true, message: `${rows.length} sales line${rows.length === 1 ? "" : "s"} imported (same order + SKU updates the earlier line).${p.problems.length ? ` ${p.problems.slice(0, 3).join(" ")}` : ""}` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Import failed." };
  }
}
