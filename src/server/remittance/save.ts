import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, TablesInsert } from "@/lib/supabase/database.types";
import type { ParsedRemittance } from "./report";

type Db = SupabaseClient<Database>;

export interface SaveResult {
  created: number;
  updated: number;
  items: number;
  /** Shipments in the app matched by AWB (their COD record is linked / marked remitted). */
  matched: number;
  /** AWBs in the report that aren't in the app (kept on the remittance, shown as such). */
  notInApp: number;
  /** AWBs another remittance already paid: not counted again, flagged by the reconciliation. */
  alreadyRemitted: { awb: string; otherRef: string }[];
  errors: string[];
}

const DAY = 86_400_000;
const istNoon = (d: string) => `${d}T12:00:00+05:30`;

/**
 * Save parsed remittances for one courier. Idempotent: the same report uploaded again updates the
 * same rows (unique courier + remittance id; items unique per remittance + AWB) and replaces the
 * remittance's shipment list with the uploaded one.
 *
 * Each shipment's COD can be paid by one remittance only (cod_records.remittance_id). The courier
 * that pays is whichever report lists the AWB, so a Shipway-booked parcel carried by Delhivery is
 * matched from Shipway's report even though Delhivery tracks it; if a second remittance (same or
 * another courier) lists it too, it's recorded on that remittance but not counted again.
 */
export async function saveRemittances(db: Db, courierId: string, list: ParsedRemittance[], opts: { source?: "report" | "api" | "manual" | "demo"; isDemo?: boolean; now?: Date; budgetMs?: number } = {}): Promise<SaveResult> {
  const started = Date.now();
  const out: SaveResult = { created: 0, updated: 0, items: 0, matched: 0, notInApp: 0, alreadyRemitted: [], errors: [] };
  const now = (opts.now ?? new Date()).toISOString();

  for (const r of list) {
    if (opts.budgetMs && Date.now() - started > opts.budgetMs) {
      out.errors.push(`Stopped after ${out.created + out.updated} of ${list.length} remittances (time limit): upload the same file again to finish; nothing is duplicated.`);
      break;
    }
    try {
      const { data: existing } = await db.from("remittances").select("id").eq("courier_id", courierId).eq("remittance_ref", r.ref).maybeSingle();
      const row: TablesInsert<"remittances"> = {
        courier_id: courierId,
        remittance_ref: r.ref,
        utr: r.utr,
        remitted_on: r.remittedOn,
        gross_amount: r.gross,
        freight_deduction: r.deductions.freight,
        cod_charges: r.deductions.codCharges,
        rto_charges: r.deductions.rtoCharges,
        other_deductions: r.deductions.other,
        net_amount: r.net,
        status: r.status,
        source: opts.source ?? "report",
        raw: { rows: r.raw, warnings: r.warnings } as unknown as Json,
        is_demo: opts.isDemo ?? false,
        imported_at: now,
      };
      const { data: saved, error } = await db.from("remittances").upsert(row, { onConflict: "courier_id,remittance_ref" }).select("id").single();
      if (error || !saved) throw new Error(`Saving remittance ${r.ref}: ${error?.message ?? "no row"}`);
      if (existing) out.updated++;
      else out.created++;

      // Shipments in this remittance, matched by AWB (any courier: the payer may be the aggregator).
      const awbs = r.items.map((i) => i.awb);
      const shipmentByAwb = new Map<string, { id: string; payment_type: string; delivered_at: string | null }>();
      for (let i = 0; i < awbs.length; i += 200) {
        const chunk = awbs.slice(i, i + 200);
        // AWBs match case-insensitively: query the report's spelling plus upper- and lower-case.
        const variants = [...new Set(chunk.flatMap((a) => [a, a.toUpperCase(), a.toLowerCase()]))];
        const { data } = await db.from("shipments").select("id, awb, payment_type, delivered_at").eq("is_demo", opts.isDemo ?? false).in("awb", variants);
        for (const s of data ?? []) if (s.awb) shipmentByAwb.set(s.awb.toUpperCase(), { id: s.id, payment_type: s.payment_type, delivered_at: s.delivered_at });
      }

      // Replace the item list with the uploaded one.
      await db.from("remittance_items").delete().eq("remittance_id", saved.id).not("awb", "in", `(${awbs.map((a) => `"${a.replace(/"/g, "")}"`).join(",") || '""'})`);
      const items: TablesInsert<"remittance_items">[] = r.items.map((i) => ({
        remittance_id: saved.id,
        shipment_id: shipmentByAwb.get(i.awb.toUpperCase())?.id ?? null,
        awb: i.awb,
        order_no: i.orderNo,
        cod_amount: i.codAmount,
        delivered_on: i.deliveredOn,
        raw: i.raw as unknown as Json,
      }));
      for (let i = 0; i < items.length; i += 500) {
        const { error: itemErr } = await db.from("remittance_items").upsert(items.slice(i, i + 500), { onConflict: "remittance_id,awb" });
        if (itemErr) throw new Error(`Saving shipments of remittance ${r.ref}: ${itemErr.message}`);
      }
      out.items += items.length;
      out.notInApp += items.filter((i) => !i.shipment_id).length;

      // Link each matched shipment's COD record to this remittance (once).
      const matched = r.items.flatMap((i) => (shipmentByAwb.has(i.awb.toUpperCase()) ? [{ item: i, shipment: shipmentByAwb.get(i.awb.toUpperCase())! }] : []));
      out.matched += matched.length;
      const ids = matched.map((m) => m.shipment.id);
      const cods = new Map<string, { id: string; remittance_id: string | null; amount: number; collected_at: string | null }>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await db.from("cod_records").select("id, shipment_id, remittance_id, amount, collected_at").in("shipment_id", ids.slice(i, i + 200));
        for (const c of data ?? []) cods.set(c.shipment_id, { id: c.id, remittance_id: c.remittance_id, amount: Number(c.amount), collected_at: c.collected_at });
      }
      const otherIds = [...new Set([...cods.values()].map((c) => c.remittance_id).filter((v): v is string => Boolean(v) && v !== saved.id))];
      const otherRefs = new Map<string, string>();
      if (otherIds.length) {
        const { data } = await db.from("remittances").select("id, remittance_ref").in("id", otherIds);
        for (const o of data ?? []) otherRefs.set(o.id, o.remittance_ref);
      }
      // A shipment the re-uploaded report no longer lists isn't paid by this remittance any more.
      const keep = new Set(ids);
      const { data: linked } = await db.from("cod_records").select("id, shipment_id").eq("remittance_id", saved.id);
      for (const l of (linked ?? []).filter((x) => !keep.has(x.shipment_id))) {
        await db.from("cod_records").update({ remittance_id: null, utr: null, remittance_ref: null, remitted_at: null, remitted_amount: null, status: "COLLECTED" }).eq("id", l.id);
      }
      const remitted = r.status === "REMITTED";
      const remittedAt = r.remittedOn ? istNoon(r.remittedOn) : now;
      // Per-AWB deductions are what the courier actually charged for that shipment.
      const chargeLines = matched.flatMap(({ item, shipment }) => remittanceChargeLines(shipment.id, item, r.ref));
      for (let i = 0; i < chargeLines.length; i += 500) {
        const { error: ce } = await db.from("shipment_charges").upsert(chargeLines.slice(i, i + 500), { onConflict: "shipment_id,kind,basis,source" });
        if (ce) out.errors.push(`Charges of remittance ${r.ref}: ${ce.message}`);
      }
      for (const { item, shipment } of matched) {
        const cod = cods.get(shipment.id);
        if (cod?.remittance_id && cod.remittance_id !== saved.id) {
          out.alreadyRemitted.push({ awb: item.awb, otherRef: otherRefs.get(cod.remittance_id) ?? cod.remittance_id });
          continue;
        }
        const collectedAt = cod?.collected_at ?? shipment.delivered_at ?? (item.deliveredOn ? istNoon(item.deliveredOn) : remitted ? remittedAt : null);
        const update = {
          remittance_id: saved.id,
          utr: r.utr,
          remittance_ref: r.ref,
          ...(remitted ? { status: "REMITTED" as const, remitted_at: remittedAt, remitted_amount: item.codAmount ?? cod?.amount ?? 0 } : { status: "COLLECTED" as const }),
          collected_at: collectedAt,
        };
        if (cod) {
          const { error: e } = await db.from("cod_records").update(update).eq("id", cod.id);
          if (e) out.errors.push(`COD of ${item.awb}: ${e.message}`);
        } else {
          // Not COD in our records (e.g. booked as prepaid) but the courier remitted COD for it:
          // keep the courier's figure; the reconciliation flags it as a mismatch with our record.
          const { error: e } = await db.from("cod_records").insert({ shipment_id: shipment.id, amount: 0, currency: "INR", notes: "Created from a courier remittance: not COD in our records.", ...update });
          if (e) out.errors.push(`COD of ${item.awb}: ${e.message}`);
        }
      }
    } catch (e) {
      out.errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}

/** Expected remittance date for a delivery (courier cycle in days): yyyy-mm-dd, IST. */
export function expectedRemittanceOn(collectedAt: string, days: number): string {
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(collectedAt));
  return new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/**
 * Recompute the expected remittance date of COD still owed (COLLECTED) after a cycle change:
 * courier override (couriers.settings.remittance_days), else the app default. Returns how many
 * records changed.
 */
export async function redateExpected(db: Db, opts: { courierId?: string } = {}): Promise<number> {
  const [{ data: app }, { data: couriers }] = await Promise.all([db.from("app_settings").select("cod_remittance_days").maybeSingle(), db.from("couriers").select("id, settings")]);
  const fallback = app?.cod_remittance_days ?? 7;
  const cycle = new Map((couriers ?? []).map((c) => [c.id, (c.settings as { remittance_days?: number } | null)?.remittance_days ?? fallback]));
  let changed = 0;
  for (let from = 0; from < 100_000; from += 1000) {
    const { data } = await db
      .from("cod_records")
      .select("id, collected_at, expected_remittance_on, shipment:shipments!inner(courier_id, aggregator_courier_id)")
      .eq("status", "COLLECTED")
      .not("collected_at", "is", null)
      .order("id")
      .range(from, from + 999);
    for (const c of data ?? []) {
      // The paying account: the aggregator it was booked through, else the courier.
      const payer = c.shipment.aggregator_courier_id ?? c.shipment.courier_id;
      if (opts.courierId && payer !== opts.courierId) continue;
      const expected = expectedRemittanceOn(c.collected_at!, (payer ? cycle.get(payer) : undefined) ?? fallback);
      if (expected === c.expected_remittance_on) continue;
      await db.from("cod_records").update({ expected_remittance_on: expected }).eq("id", c.id);
      changed++;
    }
    if (!data || data.length < 1000) break;
  }
  return changed;
}

/** A remittance line's per-AWB deductions → ACTUAL charge lines (pure: unit-tested). */
export function remittanceChargeLines(shipmentId: string, item: ParsedRemittance["items"][number], ref: string) {
  const c = item.charges;
  if (!c) return [];
  const kinds: [Database["public"]["Enums"]["charge_kind"], number][] = [
    ["FREIGHT", c.freight],
    ["COD", c.codCharges],
    ["RTO", c.rtoCharges],
    ["OTHER", c.other],
  ];
  return kinds.filter(([, v]) => v > 0).map(([kind, amount]) => ({ shipment_id: shipmentId, kind, basis: "ACTUAL" as const, amount, source: "remittance", reference: `remittance ${ref}` }));
}
