import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { CodRow, RemittanceRow } from "./summary";

type Db = SupabaseClient<Database>;

export interface CodListRow extends CodRow {
  id: string;
  shipmentId: string;
  awb: string | null;
  orderNo: string;
  /** courierId / courierName: the account that pays the COD (the aggregator it was booked through, else the courier). */
  courierName: string;
  /** The courier that carries / tracks the parcel (differs from the payer for aggregator bookings). */
  carrierName: string;
  shipmentStatus: string;
  remittanceId: string | null;
  remittanceRef: string | null;
  utr: string | null;
  remittedAt: string | null;
  isDemo: boolean;
}

export interface RemittanceListRow extends RemittanceRow {
  id: string;
  courierName: string;
  ref: string;
  utr: string | null;
  freight: number;
  codCharges: number;
  rtoCharges: number;
  other: number;
  source: string;
  items: number;
  notInApp: number;
  bankReceivedOn: string | null;
  bankAmount: number | null;
  isDemo: boolean;
}

const ist = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso)) : null);

/** Every COD record (paged; RLS applies with the session client). */
export async function loadCodRows(db: Db): Promise<CodListRow[]> {
  const out: CodListRow[] = [];
  const { data: couriers } = await db.from("couriers").select("id, name");
  const nameOf = new Map((couriers ?? []).map((c) => [c.id, c.name]));
  for (let from = 0; from < 100_000; from += 1000) {
    const { data, error } = await db
      .from("cod_records")
      .select("id, amount, status, collected_at, expected_remittance_on, remitted_amount, remitted_at, remittance_id, remittance_ref, utr, shipment:shipments!inner(id, awb, order_no, current_status, courier_id, aggregator_courier_id, is_demo)")
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const c of data ?? []) {
      out.push({
        id: c.id,
        shipmentId: c.shipment.id,
        awb: c.shipment.awb,
        orderNo: c.shipment.order_no,
        courierId: c.shipment.aggregator_courier_id ?? c.shipment.courier_id,
        courierName: nameOf.get(c.shipment.aggregator_courier_id ?? c.shipment.courier_id ?? "") ?? "—",
        carrierName: nameOf.get(c.shipment.courier_id ?? "") ?? "—",
        shipmentStatus: c.shipment.current_status,
        amount: Number(c.amount),
        status: c.status,
        collectedOn: ist(c.collected_at),
        expectedOn: c.expected_remittance_on,
        remittedAmount: c.remitted_amount === null ? null : Number(c.remitted_amount),
        remittanceId: c.remittance_id,
        remittanceRef: c.remittance_ref,
        utr: c.utr,
        remittedAt: c.remitted_at,
        isDemo: c.shipment.is_demo,
      });
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Every remittance with its item counts. */
export async function loadRemittances(db: Db): Promise<RemittanceListRow[]> {
  const out: RemittanceListRow[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db
      .from("remittances")
      .select("id, courier_id, remittance_ref, utr, remitted_on, status, gross_amount, freight_deduction, cod_charges, rto_charges, other_deductions, net_amount, source, bank_received_on, bank_amount, is_demo, courier:couriers(name)")
      .order("remitted_on", { ascending: false, nullsFirst: true })
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      const freight = Number(r.freight_deduction);
      const codCharges = Number(r.cod_charges);
      const rtoCharges = Number(r.rto_charges);
      const other = Number(r.other_deductions);
      out.push({
        id: r.id,
        courierId: r.courier_id,
        courierName: r.courier?.name ?? "—",
        ref: r.remittance_ref,
        utr: r.utr,
        remittedOn: r.remitted_on,
        status: r.status,
        gross: Number(r.gross_amount),
        freight,
        codCharges,
        rtoCharges,
        other,
        deductions: Math.round((freight + codCharges + rtoCharges + other) * 100) / 100,
        net: Number(r.net_amount),
        source: r.source,
        items: 0,
        notInApp: 0,
        bankReceivedOn: r.bank_received_on,
        bankAmount: r.bank_amount === null ? null : Number(r.bank_amount),
        isDemo: r.is_demo,
      });
    }
    if (!data || data.length < 1000) break;
  }
  // Item counts (and AWBs not in the app) per remittance.
  const byId = new Map(out.map((r) => [r.id, r]));
  for (let from = 0; from < 500_000; from += 1000) {
    const { data, error } = await db.from("remittance_items").select("remittance_id, shipment_id").order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const it of data ?? []) {
      const r = byId.get(it.remittance_id);
      if (!r) continue;
      r.items++;
      if (!it.shipment_id) r.notInApp++;
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}
