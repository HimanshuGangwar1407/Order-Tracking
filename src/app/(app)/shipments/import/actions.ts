"use server";

import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { courierChoices } from "@/server/shipments/couriers";
import { createShipment } from "@/server/shipments/create";
import { parseImport, readSpreadsheet, type ImportShipment } from "@/server/shipments/import";

const MAX_BYTES = 4 * 1024 * 1024;

export interface ImportPreview {
  ok: boolean;
  message?: string;
  problems?: string[];
  columns?: string[];
  shipments?: (Omit<ImportShipment, "input"> & { existing: boolean; valid: boolean })[];
}

export interface ImportResult {
  ok: boolean;
  message: string;
  created?: number;
  booked?: number;
  failed?: { orderNo: string; message: string }[];
}

async function load(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose a CSV or Excel (.xlsx) file.");
  if (file.size > MAX_BYTES) throw new Error("The file is larger than 4 MB: split it into smaller files.");
  const couriers = await courierChoices();
  const table = await readSpreadsheet(file.name, await file.arrayBuffer());
  const parsed = parseImport(table, couriers, { maxShipments: 1000 });
  // Shipments already in the app (same courier + AWB) are skipped.
  const db = await supabaseServer();
  const awbs = parsed.shipments.map((s) => s.awb).filter((a): a is string => Boolean(a));
  const existing = new Set<string>();
  for (let i = 0; i < awbs.length; i += 300) {
    const { data } = await db.from("shipments").select("awb, courier_id").in("awb", awbs.slice(i, i + 300));
    for (const s of data ?? []) existing.add(`${s.courier_id}|${s.awb}`);
  }
  return { parsed, existing, couriers };
}

async function writer() {
  try {
    return await requirePermission("shipments.write");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

export async function previewImportAction(form: FormData): Promise<ImportPreview> {
  if (!(await writer())) return { ok: false, message: "You don't have permission to import shipments." };
  try {
    const { parsed, existing } = await load(form);
    return {
      ok: true,
      problems: parsed.problems,
      columns: parsed.columns,
      shipments: parsed.shipments.map(({ input, ...s }) => {
        const isExisting = Boolean(input?.awb && existing.has(`${input.courier_id}|${input.awb}`));
        return { ...s, existing: isExisting, valid: Boolean(input) && !isExisting };
      }),
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Reading the file failed." };
  }
}

export async function importShipmentsAction(form: FormData): Promise<ImportResult> {
  const user = await writer();
  if (!user) return { ok: false, message: "You don't have permission to import shipments." };
  const bookWithoutAwb = form.get("book") === "1";
  const started = Date.now();
  try {
    const { parsed, existing, couriers } = await load(form);
    const db = await supabaseServer();
    const system = supabaseAdmin();
    let created = 0;
    let booked = 0;
    const failed: { orderNo: string; message: string }[] = [];
    for (const s of parsed.shipments) {
      if (!s.input) continue;
      if (s.input.awb && existing.has(`${s.input.courier_id}|${s.input.awb}`)) continue;
      // Keep well inside the serverless time limit; the rest can be imported again (duplicates are skipped).
      if (Date.now() - started > 45_000) {
        failed.push({ orderNo: s.orderNo, message: "not imported: time limit reached, import the file again to continue" });
        continue;
      }
      const canBook = couriers.find((c) => c.id === s.input!.courier_id)?.canBook;
      const mode = s.input.awb ? "track" : bookWithoutAwb && canBook ? "book" : "draft";
      try {
        const outcome = await createShipment(db, system, { ...s.input, mode }, user.id, "spreadsheet");
        created++;
        if (outcome.booked) booked++;
        if (outcome.warning && mode === "book") failed.push({ orderNo: s.orderNo, message: outcome.warning });
      } catch (e) {
        failed.push({ orderNo: s.orderNo, message: e instanceof Error ? e.message : String(e) });
      }
    }
    await audit(system, { actorId: user.id, action: "shipments.import", entity: "shipments", meta: { created, booked, failed: failed.length } });
    revalidatePath("/shipments");
    return { ok: created > 0, message: `${created} shipment${created === 1 ? "" : "s"} imported${booked ? `, ${booked} booked with the courier` : ""}${failed.length ? `; ${failed.length} need attention` : ""}.`, created, booked, failed };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Import failed." };
  }
}
