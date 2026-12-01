"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Json } from "@/lib/supabase/database.types";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { upsertImported } from "@/server/imports/record";
import { guessMapping, recordsFromReport, REPORT_FIELDS, type ReportMapping } from "@/server/imports/report";
import { readSpreadsheet } from "@/server/shipments/import";
import { DemoShipmentError, refreshShipmentTracking } from "@/server/tracking/ingest";

const MAX_BYTES = 4 * 1024 * 1024;

export interface ReportPreview {
  ok: boolean;
  message?: string;
  headers?: string[];
  sample?: string[][];
  mapping?: ReportMapping;
  usedSaved?: boolean;
  rows?: number;
  shipments?: number;
  withoutAwb?: number;
  problems?: string[];
}

export interface ReportImportResult {
  ok: boolean;
  message: string;
  imported?: number;
  updated?: number;
  tracked?: number;
  errors?: string[];
}

async function writer() {
  try {
    return await requirePermission("shipments.write");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

async function loadFile(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose the CSV or Excel (.xlsx) report exported from the courier.");
  if (file.size > MAX_BYTES) throw new Error("The file is larger than 4 MB: export a shorter period, or split it.");
  return readSpreadsheet(file.name, await file.arrayBuffer());
}

async function courierOf(id: string) {
  if (!z.uuid().safeParse(id).success) throw new Error("Invalid courier.");
  const { data } = await supabaseAdmin().from("couriers").select("id, code, name, settings").eq("id", id).maybeSingle();
  if (!data) throw new Error("Courier not found.");
  return data;
}

export async function previewReportAction(courierId: string, form: FormData): Promise<ReportPreview> {
  if (!(await writer())) return { ok: false, message: "You don't have permission to import shipments." };
  try {
    const courier = await courierOf(courierId);
    const table = await loadFile(form);
    if (!table.length) return { ok: false, message: "The file is empty." };
    const saved = ((courier.settings ?? {}) as { report_mapping?: ReportMapping }).report_mapping ?? null;
    const override = form.get("mapping");
    const mapping = override ? (JSON.parse(String(override)) as ReportMapping) : guessMapping(table[0]!, saved);
    const parsed = recordsFromReport(table, mapping);
    return {
      ok: true,
      headers: table[0]!,
      sample: table.slice(1, 6),
      mapping,
      usedSaved: Boolean(saved && !override),
      rows: parsed.rows,
      shipments: parsed.records.length,
      withoutAwb: parsed.withoutAwb,
      problems: parsed.problems,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Reading the file failed." };
  }
}

const mappingSchema = z.record(z.enum(REPORT_FIELDS.map((f) => f.key) as [string, ...string[]]), z.string().max(200).nullable());

export async function importReportAction(courierId: string, form: FormData): Promise<ReportImportResult> {
  const user = await writer();
  if (!user) return { ok: false, message: "You don't have permission to import shipments." };
  const started = Date.now();
  try {
    const courier = await courierOf(courierId);
    const mapping = mappingSchema.parse(JSON.parse(String(form.get("mapping") ?? "{}"))) as ReportMapping;
    const table = await loadFile(form);
    const parsed = recordsFromReport(table, mapping);
    if (!parsed.records.length) return { ok: false, message: parsed.problems[0] ?? "No rows with an AWB to import." };

    const db = supabaseAdmin();
    // Remember the mapping for this courier: next time the same export imports in one click.
    await db.from("couriers").update({ settings: { ...((courier.settings ?? {}) as Record<string, unknown>), report_mapping: mapping } as NonNullable<Json> }).eq("id", courier.id);

    let imported = 0;
    let updated = 0;
    const errors: string[] = [];
    const created: string[] = [];
    for (const rec of parsed.records) {
      if (Date.now() - started > 40_000) {
        errors.push(`Stopped after ${imported + updated} of ${parsed.records.length} (time limit): upload the same file again to continue; nothing is duplicated.`);
        break;
      }
      try {
        const r = await upsertImported(db, rec, { source: "report", courierId: courier.id });
        if (!r) continue;
        if (r.created) {
          imported++;
          created.push(r.id);
        } else updated++;
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }
    // Full tracking history for the new ones right away (the rest is picked up by the 15-minute poll).
    let tracked = 0;
    for (const id of created) {
      if (Date.now() - started > 50_000) break;
      try {
        await refreshShipmentTracking(db, id);
        tracked++;
      } catch (e) {
        if (!(e instanceof DemoShipmentError) && errors.length < 20) errors.push(e instanceof Error ? e.message : String(e));
      }
    }
    await db.from("sync_runs").insert({
      courier_id: courier.id,
      kind: "IMPORT",
      started_at: new Date(started).toISOString(),
      finished_at: new Date().toISOString(),
      ok: errors.length === 0,
      processed: imported + updated,
      failed: errors.length,
      imported,
      updated,
      error: errors[0]?.slice(0, 500) ?? null,
      details: { via: "report upload", rows: parsed.rows, tracked, errors: errors.slice(0, 10) } as Json,
    });
    await audit(db, { actorId: user.id, action: "import.report", entity: "shipments", meta: { courier: courier.code, imported, updated, tracked } });
    revalidatePath("/couriers");
    revalidatePath("/shipments");
    return {
      ok: imported + updated > 0,
      message: `${imported} new shipment${imported === 1 ? "" : "s"} imported, ${updated} updated${tracked ? `, tracking fetched for ${tracked}` : ""}.`,
      imported,
      updated,
      tracked,
      errors: errors.slice(0, 20),
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Import failed." };
  }
}
