/**
 * Courier COD remittance reports (CSV / Excel exported from the Shipway, Delhivery One or Ekart
 * dashboards) → remittances with their shipments. None of the three couriers documents a
 * remittance API, so this upload is how remittances get into the app.
 *
 * Reports come in two layouts, both supported:
 * - one row per shipment (AWB) with the remittance id / UTR / date on every row;
 * - one row per remittance (no AWB column): totals only.
 * Amount columns (gross, deductions, net) are either per shipment row (summed) or remittance
 * totals repeated on every row (taken once): the uploader says which (`totalsRepeated`).
 *
 * Pure (no I/O): unit-tested with sample reports.
 */
import { reportDate } from "@/server/imports/report";

export const REMITTANCE_FIELDS = [
  { key: "remittance_ref", label: "Remittance / batch / CRF ID" },
  { key: "utr", label: "UTR / bank reference" },
  { key: "remitted_on", label: "Remittance date" },
  { key: "awb", label: "AWB / tracking ID" },
  { key: "order_no", label: "Order no." },
  { key: "cod_amount", label: "COD amount (per shipment)" },
  { key: "delivered_on", label: "Delivered date" },
  { key: "gross_amount", label: "Gross COD amount" },
  { key: "freight", label: "Freight / shipping deduction" },
  { key: "cod_charges", label: "COD charges" },
  { key: "rto_charges", label: "RTO charges" },
  { key: "other_deductions", label: "Other deductions" },
  { key: "net_amount", label: "Net amount paid" },
  { key: "status", label: "Status" },
] as const;
export type RemittanceField = (typeof REMITTANCE_FIELDS)[number]["key"];
/** field → column header in the file (null: not in the file). Saved per courier. */
export type RemittanceMapping = Partial<Record<RemittanceField, string | null>> & {
  /** Gross / deduction / net columns hold the remittance's totals, repeated on each row. */
  totals_repeated?: boolean | null;
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Header names seen in courier exports (matched case- and punctuation-insensitively). */
const ALIASES: Record<RemittanceField, string[]> = {
  remittance_ref: ["remittanceid", "remittanceno", "remittancenumber", "remittanceref", "crfid", "crfno", "crf", "batchid", "batchno", "payoutid", "settlementid", "codremittanceid", "remittancebatch"],
  utr: ["utr", "utrno", "utrnumber", "utrid", "bankreference", "bankrefno", "bankreferenceno", "banktransactionid", "transactionreference", "neftreference", "neftutr"],
  remitted_on: ["remittancedate", "remitteddate", "remittedon", "paymentdate", "payoutdate", "settlementdate", "creditdate", "transferdate", "paiddate"],
  awb: ["awb", "awbno", "awbnumber", "waybill", "waybillno", "waybillnumber", "trackingid", "trackingno", "trackingnumber", "wbn"],
  order_no: ["orderno", "orderid", "ordernumber", "order", "clientorderid", "sellerorderid", "referenceno"],
  cod_amount: ["codamount", "cod", "codcollected", "collectedamount", "collectableamount", "codvalue", "shipmentcodamount"],
  delivered_on: ["delivereddate", "deliverydate", "deliveredon", "delivereddatetime", "deliverydatetime"],
  gross_amount: ["grossamount", "gross", "totalcod", "totalcodamount", "codtotal", "grosscod", "grossremittance"],
  freight: ["freight", "freightcharges", "freightcharge", "freightdeduction", "shippingcharges", "shippingcharge", "forwardcharges", "shippingcost"],
  cod_charges: ["codcharges", "codcharge", "codfee", "codfees", "codhandlingcharges"],
  rto_charges: ["rtocharges", "rtocharge", "rtofreight", "returncharges"],
  other_deductions: ["otherdeductions", "otherdeduction", "deductions", "deduction", "adjustments", "adjustment", "tds"],
  net_amount: ["netamount", "net", "netremittance", "netpayable", "amountremitted", "remittedamount", "remittanceamount", "amountpaid", "payoutamount", "transferamount", "finalamount"],
  status: ["status", "remittancestatus", "paymentstatus", "payoutstatus"],
};

/** Saved mapping first (when its headers are in this file), else guesses from common names. */
export function guessRemittanceMapping(headers: string[], saved?: RemittanceMapping | null): RemittanceMapping {
  const byKey = new Map(headers.map((h) => [norm(h), h]));
  const used = new Set<string>();
  const out: RemittanceMapping = {};
  for (const f of REMITTANCE_FIELDS) {
    const fromSaved = saved?.[f.key];
    if (fromSaved && headers.includes(fromSaved)) {
      out[f.key] = fromSaved;
      used.add(fromSaved);
    } else if (saved && f.key in saved && saved[f.key] === null) {
      out[f.key] = null;
    }
  }
  for (const f of REMITTANCE_FIELDS) {
    if (f.key in out) continue;
    const hit = ALIASES[f.key].map((a) => byKey.get(a)).find((h): h is string => Boolean(h) && !used.has(h!));
    out[f.key] = hit ?? null;
    if (hit) used.add(hit);
  }
  out.totals_repeated = saved?.totals_repeated ?? false;
  return out;
}

/** "₹1,234.50", "(120.00)", "-120", "1 234" → number; empty / junk → null. */
export function money(v: string | undefined | null): number | null {
  const t = v?.trim();
  if (!t) return null;
  const negative = /^\(.*\)$/.test(t) || t.startsWith("-");
  const n = Number(t.replace(/[(),₹\s]|INR|Rs\.?/gi, "").replace(/^-/, ""));
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}
const round2 = (n: number) => Math.round(n * 100) / 100;

export type RemittanceStatus = "PENDING" | "PROCESSING" | "REMITTED";
export function remittanceStatus(raw: string | null | undefined, hasDate: boolean): RemittanceStatus {
  const s = (raw ?? "").toLowerCase();
  if (/process|initiat|progress|in transit|under/.test(s)) return "PROCESSING";
  if (/pend|due|schedul|hold|await|unpaid|not paid/.test(s)) return "PENDING";
  if (/remit|paid|success|complet|credit|settl|done|transfer/.test(s)) return "REMITTED";
  return hasDate ? "REMITTED" : "PENDING";
}

export interface Deductions {
  freight: number;
  codCharges: number;
  rtoCharges: number;
  other: number;
}

/**
 * Gross − deductions = net. Deductions are stored as positive amounts whatever sign the report
 * uses. Missing gross = sum of the shipments' COD; missing net = gross − deductions.
 * `mismatch` is set when the report's own net doesn't equal its gross − deductions (± ₹1).
 */
export function remittanceMath(input: { gross: number | null; itemsTotal: number; deductions: Deductions; net: number | null }) {
  const d = {
    freight: round2(Math.abs(input.deductions.freight)),
    codCharges: round2(Math.abs(input.deductions.codCharges)),
    rtoCharges: round2(Math.abs(input.deductions.rtoCharges)),
    other: round2(Math.abs(input.deductions.other)),
  };
  const totalDeductions = round2(d.freight + d.codCharges + d.rtoCharges + d.other);
  const gross = round2(input.gross ?? input.itemsTotal);
  const computedNet = round2(gross - totalDeductions);
  const net = input.net === null ? computedNet : round2(input.net);
  return { gross, deductions: d, totalDeductions, net, computedNet, mismatch: input.net !== null && Math.abs(net - computedNet) > 1 };
}

export interface ParsedRemittanceItem {
  awb: string;
  orderNo: string | null;
  codAmount: number | null;
  deliveredOn: string | null; // yyyy-mm-dd
  /** Per-shipment deductions, when the report lists them per row (not remittance totals). */
  charges?: { freight: number; codCharges: number; rtoCharges: number; other: number } | null;
  raw: Record<string, string>;
}

export interface ParsedRemittance {
  ref: string;
  utr: string | null;
  remittedOn: string | null; // yyyy-mm-dd
  status: RemittanceStatus;
  gross: number;
  deductions: Deductions;
  totalDeductions: number;
  net: number;
  items: ParsedRemittanceItem[];
  rows: number;
  warnings: string[];
  raw: Record<string, string>[];
}

export interface RemittanceParse {
  remittances: ParsedRemittance[];
  rows: number;
  skipped: number;
  problems: string[];
}

const ymd = (v: string | undefined) => reportDate(v)?.slice(0, 10) ?? null;
/** AWB as the report writes it (spaces removed); compared case-insensitively. */
const cleanAwb = (v: string | undefined) => (v ?? "").trim().replace(/\s+/g, "");

/** Table (header row + rows) → remittances grouped by remittance id (else UTR). */
export function parseRemittanceReport(table: string[][], mapping: RemittanceMapping): RemittanceParse {
  const [header, ...body] = table;
  const problems: string[] = [];
  if (!header) return { remittances: [], rows: 0, skipped: 0, problems: ["The file is empty."] };
  if (!mapping.remittance_ref && !mapping.utr) {
    return { remittances: [], rows: body.length, skipped: body.length, problems: ["Map the remittance ID or the UTR column: remittances are grouped by it."] };
  }
  const idx = (f: RemittanceField) => (mapping[f] ? header.indexOf(mapping[f]!) : -1);
  const cols = Object.fromEntries(REMITTANCE_FIELDS.map((f) => [f.key, idx(f.key)])) as Record<RemittanceField, number>;
  const get = (row: string[], f: RemittanceField) => (cols[f] >= 0 ? (row[cols[f]] ?? "").trim() : "");
  const repeated = Boolean(mapping.totals_repeated);

  interface Acc {
    ref: string;
    utr: string | null;
    dates: Set<string>;
    statusRaw: string | null;
    sums: Record<"gross_amount" | "freight" | "cod_charges" | "rto_charges" | "other_deductions" | "net_amount", number | null>;
    items: Map<string, ParsedRemittanceItem>;
    rows: number;
    warnings: string[];
    raw: Record<string, string>[];
  }
  const groups = new Map<string, Acc>();
  let skipped = 0;
  let excelMangled = 0;
  const AMOUNT_FIELDS = ["gross_amount", "freight", "cod_charges", "rto_charges", "other_deductions", "net_amount"] as const;

  body.forEach((row) => {
    if (row.every((c) => !c?.trim())) return; // blank line
    const ref = get(row, "remittance_ref") || get(row, "utr");
    if (!ref) {
      skipped++;
      return;
    }
    const key = ref.toUpperCase();
    const g =
      groups.get(key) ??
      ({ ref, utr: null, dates: new Set(), statusRaw: null, sums: { gross_amount: null, freight: null, cod_charges: null, rto_charges: null, other_deductions: null, net_amount: null }, items: new Map(), rows: 0, warnings: [], raw: [] } as Acc);
    groups.set(key, g);
    g.rows++;
    const rawRow = Object.fromEntries(header.map((h, i) => [h, row[i] ?? ""]));
    if (g.raw.length < 500) g.raw.push(rawRow);
    const utr = get(row, "utr");
    if (utr && !g.utr) g.utr = utr;
    const date = ymd(get(row, "remitted_on"));
    if (date) g.dates.add(date);
    if (!g.statusRaw && get(row, "status")) g.statusRaw = get(row, "status");
    for (const f of AMOUNT_FIELDS) {
      const v = money(get(row, f));
      if (v === null) continue;
      if (repeated) g.sums[f] ??= v; // remittance total, repeated on each row: take it once
      else g.sums[f] = round2((g.sums[f] ?? 0) + v);
    }
    const awb = cleanAwb(get(row, "awb"));
    if (awb) {
      if (/^\d(\.\d+)?E\+\d+$/i.test(awb)) excelMangled++;
      if (g.items.has(awb.toUpperCase())) {
        g.warnings.push(`AWB ${awb} appears more than once in remittance ${ref}: counted once.`);
        return;
      }
      // Without a COD-per-shipment column, a per-row gross amount is that shipment's COD.
      const cod = mapping.cod_amount ? money(get(row, "cod_amount")) : !repeated ? money(get(row, "gross_amount")) : null;
      const rowCharge = (f: RemittanceField) => Math.abs(money(get(row, f)) ?? 0);
      const charges = !repeated && (mapping.freight || mapping.cod_charges || mapping.rto_charges || mapping.other_deductions) ? { freight: rowCharge("freight"), codCharges: rowCharge("cod_charges"), rtoCharges: rowCharge("rto_charges"), other: rowCharge("other_deductions") } : null;
      g.items.set(awb.toUpperCase(), { awb, orderNo: get(row, "order_no") || null, codAmount: cod, deliveredOn: ymd(get(row, "delivered_on")), charges, raw: rawRow });
    }
  });

  if (skipped) problems.push(`${skipped} row${skipped === 1 ? "" : "s"} without a remittance ID or UTR skipped.`);
  if (excelMangled) problems.push(`${excelMangled} AWB${excelMangled === 1 ? " looks" : "s look"} like Excel scientific notation (e.g. 1.23E+11): export the report as CSV or format the AWB column as text.`);

  const remittances: ParsedRemittance[] = [];
  for (const g of groups.values()) {
    const items = [...g.items.values()];
    const itemsTotal = round2(items.reduce((n, i) => n + (i.codAmount ?? 0), 0));
    const m = remittanceMath({
      gross: g.sums.gross_amount,
      itemsTotal,
      deductions: { freight: g.sums.freight ?? 0, codCharges: g.sums.cod_charges ?? 0, rtoCharges: g.sums.rto_charges ?? 0, other: g.sums.other_deductions ?? 0 },
      net: g.sums.net_amount,
    });
    const warnings = [...g.warnings];
    if (m.mismatch) warnings.push(`Remittance ${g.ref}: net ₹${m.net} in the report differs from gross ₹${m.gross} − deductions ₹${m.totalDeductions} = ₹${m.computedNet}.`);
    if (g.dates.size > 1) warnings.push(`Remittance ${g.ref} has ${g.dates.size} different dates: the latest is used.`);
    if (items.length && mapping.cod_amount && g.sums.gross_amount !== null && Math.abs(m.gross - itemsTotal) > 1) {
      warnings.push(`Remittance ${g.ref}: gross ₹${m.gross} differs from the sum of its shipments' COD ₹${itemsTotal}.`);
    }
    const remittedOn = [...g.dates].sort().at(-1) ?? null;
    remittances.push({
      ref: g.ref,
      utr: g.utr,
      remittedOn,
      status: remittanceStatus(g.statusRaw, Boolean(remittedOn)),
      gross: m.gross,
      deductions: m.deductions,
      totalDeductions: m.totalDeductions,
      net: m.net,
      items,
      rows: g.rows,
      warnings,
      raw: g.raw,
    });
  }
  remittances.sort((a, b) => (b.remittedOn ?? "").localeCompare(a.remittedOn ?? "") || a.ref.localeCompare(b.ref));
  return { remittances, rows: body.filter((r) => r.some((c) => c?.trim())).length, skipped, problems };
}
