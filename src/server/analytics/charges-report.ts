/**
 * Courier charges / invoice report (CSV / Excel, per AWB) → ACTUAL shipping charges. None of the
 * couriers documents an API for actual charges or weight-discrepancy charges, so this upload (and
 * per-AWB remittance deductions) is where actual costs come from. Pure: unit-tested.
 */
import { money } from "@/server/remittance/report";

export const CHARGE_FIELDS = [
  { key: "awb", label: "AWB / tracking ID", kind: null },
  { key: "freight", label: "Freight / forward charge", kind: "FREIGHT" },
  { key: "cod", label: "COD charge", kind: "COD" },
  { key: "fuel", label: "Fuel surcharge", kind: "FUEL" },
  { key: "gst", label: "GST / tax on charges", kind: "GST" },
  { key: "weight_discrepancy", label: "Weight discrepancy charge", kind: "WEIGHT_DISCREPANCY" },
  { key: "rto", label: "RTO charge", kind: "RTO" },
  { key: "reverse", label: "Reverse / return pickup charge", kind: "REVERSE" },
  { key: "other", label: "Other charges", kind: "OTHER" },
  { key: "total", label: "Total charged (used when no breakdown)", kind: null },
] as const;
export type ChargeField = (typeof CHARGE_FIELDS)[number]["key"];
export type ChargeMapping = Partial<Record<ChargeField, string | null>>;
export type ChargeKind = "FREIGHT" | "COD" | "FUEL" | "GST" | "WEIGHT_DISCREPANCY" | "RTO" | "REVERSE" | "OTHER";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIASES: Record<ChargeField, string[]> = {
  awb: ["awb", "awbno", "awbnumber", "waybill", "waybillno", "trackingid", "trackingnumber", "wbn"],
  freight: ["freight", "freightcharge", "freightcharges", "forwardcharge", "forwardcharges", "shippingcharge", "shippingcharges", "deliverycharge", "basefreight"],
  cod: ["codcharge", "codcharges", "codfee", "codfees"],
  fuel: ["fuel", "fuelsurcharge", "fuelcharge", "fsc"],
  gst: ["gst", "tax", "taxes", "igst", "gstamount", "taxamount"],
  weight_discrepancy: ["weightdiscrepancy", "weightdiscrepancycharge", "excessweightcharge", "weightdispute", "excessweight", "weightdifferencecharge"],
  rto: ["rto", "rtocharge", "rtocharges", "rtofreight", "returncharge"],
  reverse: ["reverse", "reversecharge", "reversepickupcharge", "reversefreight"],
  other: ["other", "othercharges", "othercharge", "misc", "miscellaneous", "adjustment"],
  total: ["total", "totalcharge", "totalcharges", "totalamount", "amount", "netamount", "billedamount", "invoiceamount"],
};

export function guessChargeMapping(headers: string[], saved?: ChargeMapping | null): ChargeMapping {
  const byKey = new Map(headers.map((h) => [norm(h), h]));
  const used = new Set<string>();
  const out: ChargeMapping = {};
  for (const f of CHARGE_FIELDS) {
    const s = saved?.[f.key];
    if (s && headers.includes(s)) {
      out[f.key] = s;
      used.add(s);
    } else if (saved && f.key in saved && saved[f.key] === null) out[f.key] = null;
  }
  for (const f of CHARGE_FIELDS) {
    if (f.key in out) continue;
    const hit = ALIASES[f.key].map((a) => byKey.get(a)).find((h): h is string => Boolean(h) && !used.has(h!));
    out[f.key] = hit ?? null;
    if (hit) used.add(hit);
  }
  return out;
}

export interface ChargeRow {
  awb: string;
  lines: { kind: ChargeKind; amount: number }[];
}

/** Rows → charges per AWB (several rows of one AWB add up). Total is used only without a breakdown. */
export function parseChargesReport(table: string[][], mapping: ChargeMapping): { rows: ChargeRow[]; skipped: number; problems: string[] } {
  const [header, ...body] = table;
  if (!header) return { rows: [], skipped: 0, problems: ["The file is empty."] };
  if (!mapping.awb) return { rows: [], skipped: body.length, problems: ["Map the AWB column."] };
  const kinds = CHARGE_FIELDS.filter((f) => f.kind && mapping[f.key]) as { key: ChargeField; kind: ChargeKind }[];
  if (!kinds.length && !mapping.total) return { rows: [], skipped: body.length, problems: ["Map at least one charge column (or the total)."] };
  const at = (f: ChargeField) => (mapping[f] ? header.indexOf(mapping[f]!) : -1);
  const byAwb = new Map<string, Map<ChargeKind, number>>();
  let skipped = 0;
  for (const row of body) {
    if (row.every((c) => !c?.trim())) continue;
    const awb = (row[at("awb")] ?? "").trim().replace(/\s+/g, "");
    if (!awb) {
      skipped++;
      continue;
    }
    const m = byAwb.get(awb.toUpperCase()) ?? new Map<ChargeKind, number>();
    byAwb.set(awb.toUpperCase(), m);
    (m as Map<ChargeKind, number> & { awb?: string }).awb ??= awb;
    let any = false;
    for (const k of kinds) {
      const v = money(row[at(k.key)]);
      if (v === null || v === 0) continue;
      any = true;
      m.set(k.kind, Math.round(((m.get(k.kind) ?? 0) + v) * 100) / 100);
    }
    if (!any && mapping.total) {
      const total = money(row[at("total")]);
      if (total) m.set("FREIGHT", Math.round(((m.get("FREIGHT") ?? 0) + total) * 100) / 100);
    }
  }
  const rows = [...byAwb.values()].map((m) => ({ awb: (m as Map<ChargeKind, number> & { awb?: string }).awb!, lines: [...m].map(([kind, amount]) => ({ kind, amount })) })).filter((r) => r.lines.length);
  return { rows, skipped, problems: skipped ? [`${skipped} row${skipped === 1 ? "" : "s"} without an AWB skipped.`] : [] };
}
