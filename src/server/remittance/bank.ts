/**
 * Bank statement matching (optional upload): which remittances actually arrived. A statement line
 * matches a remittance when the remittance's UTR appears in the line's narration / reference.
 * Pure: unit-tested.
 */
import { reportDate } from "@/server/imports/report";
import { money } from "./report";

export const BANK_FIELDS = [
  { key: "date", label: "Date" },
  { key: "narration", label: "Narration / description" },
  { key: "reference", label: "Reference / cheque no." },
  { key: "credit", label: "Credit / deposit amount" },
] as const;
export type BankField = (typeof BANK_FIELDS)[number]["key"];
export type BankMapping = Partial<Record<BankField, string | null>>;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIASES: Record<BankField, string[]> = {
  date: ["date", "txndate", "transactiondate", "valuedate", "postingdate", "trandate"],
  narration: ["narration", "description", "particulars", "remarks", "transactiondetails", "details", "transactionremarks"],
  reference: ["reference", "refno", "chqrefno", "chequeno", "chqno", "referenceno", "utr", "utrno"],
  credit: ["credit", "deposit", "deposits", "creditamount", "depositamt", "cr", "amountcr", "withdrawalcredit"],
};

export function guessBankMapping(headers: string[], saved?: BankMapping | null): BankMapping {
  const byKey = new Map(headers.map((h) => [norm(h), h]));
  const out: BankMapping = {};
  for (const f of BANK_FIELDS) {
    const s = saved?.[f.key];
    out[f.key] = s && headers.includes(s) ? s : (ALIASES[f.key].map((a) => byKey.get(a)).find(Boolean) ?? null);
  }
  return out;
}

export interface BankLine {
  date: string | null; // yyyy-mm-dd
  text: string; // narration + reference, upper-case alphanumerics only
  reference: string;
  credit: number;
}

/** Credit lines of the statement (debits and blank lines are ignored). */
export function parseBankStatement(table: string[][], mapping: BankMapping): { lines: BankLine[]; problems: string[] } {
  const [header, ...rows] = table;
  if (!header) return { lines: [], problems: ["The file is empty."] };
  if (!mapping.credit || (!mapping.narration && !mapping.reference)) return { lines: [], problems: ["Map the credit amount and the narration (or reference) columns."] };
  const at = (f: BankField) => (mapping[f] ? header.indexOf(mapping[f]!) : -1);
  const [d, n, r, c] = [at("date"), at("narration"), at("reference"), at("credit")];
  const lines: BankLine[] = [];
  for (const row of rows) {
    const credit = money(row[c]);
    if (!credit || credit <= 0) continue;
    const narration = n >= 0 ? (row[n] ?? "") : "";
    const reference = r >= 0 ? (row[r] ?? "").trim() : "";
    lines.push({ date: reportDate(d >= 0 ? row[d] : undefined)?.slice(0, 10) ?? null, text: `${narration} ${reference}`.toUpperCase().replace(/[^A-Z0-9]/g, " "), reference, credit });
  }
  return { lines, problems: [] };
}

export interface BankMatch {
  remittanceId: string;
  utr: string;
  date: string | null;
  amount: number;
  reference: string;
  /** Credited amount differs from the remittance's net by more than ₹1. */
  amountDiffers: boolean;
}

/**
 * Match remittances (with a UTR) to statement credit lines. A UTR must appear as a whole token
 * (at least 6 characters, so short ids can't match by accident). One line pays one remittance.
 */
export function matchBank(remittances: { id: string; utr: string | null; net: number }[], lines: BankLine[]): { matches: BankMatch[]; unmatched: number } {
  const used = new Set<number>();
  const matches: BankMatch[] = [];
  for (const rem of remittances) {
    const utr = rem.utr?.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!utr || utr.length < 6) continue;
    const i = lines.findIndex((l, k) => !used.has(k) && ` ${l.text} `.includes(` ${utr} `));
    if (i < 0) continue;
    used.add(i);
    const l = lines[i]!;
    matches.push({ remittanceId: rem.id, utr: rem.utr!, date: l.date, amount: l.credit, reference: l.reference, amountDiffers: Math.abs(l.credit - rem.net) > 1 });
  }
  return { matches, unmatched: remittances.filter((r) => r.utr).length - matches.length };
}
