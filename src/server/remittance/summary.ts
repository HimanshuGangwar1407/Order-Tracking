/**
 * COD & remittance figures for a period (pure: unit-tested).
 * - COD shipments count by **delivery date** (when the courier collected the cash);
 * - remittances (remitted, deductions, net paid) count by **remittance date**, as the courier
 *   dashboards report them;
 * - pending / overdue are delivered COD not yet remitted (overdue: past the expected date).
 */
export interface CodRow {
  courierId: string | null;
  amount: number;
  status: "PENDING" | "COLLECTED" | "REMITTED" | "DISPUTED";
  collectedOn: string | null; // yyyy-mm-dd (IST)
  expectedOn: string | null; // yyyy-mm-dd
  remittedAmount: number | null;
}
export interface RemittanceRow {
  courierId: string;
  remittedOn: string | null;
  status: "PENDING" | "PROCESSING" | "REMITTED";
  gross: number;
  deductions: number;
  net: number;
}
export interface CodSummary {
  deliveredCod: number;
  deliveredCount: number;
  remittedGross: number;
  remittedNet: number;
  remittances: number;
  deductions: number;
  pending: number;
  pendingCount: number;
  overdue: number;
  overdueCount: number;
  /** In remittances the courier reports as pending / processing (not yet paid). */
  inProcess: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const inRange = (d: string | null, from: string, to: string) => Boolean(d) && d! >= from && d! <= to;

export function summarizeCod(cods: CodRow[], remittances: RemittanceRow[], range: { from: string; to: string }, today: string, courierId?: string | null): CodSummary {
  const c = cods.filter((x) => (!courierId || x.courierId === courierId) && x.collectedOn && inRange(x.collectedOn, range.from, range.to) && x.status !== "PENDING");
  const r = remittances.filter((x) => (!courierId || x.courierId === courierId) && inRange(x.remittedOn, range.from, range.to));
  const paid = r.filter((x) => x.status === "REMITTED");
  const pending = c.filter((x) => x.status === "COLLECTED");
  const overdue = pending.filter((x) => x.expectedOn && x.expectedOn < today);
  const sum = <T>(xs: T[], f: (x: T) => number) => r2(xs.reduce((n, x) => n + f(x), 0));
  return {
    deliveredCod: sum(c, (x) => x.amount),
    deliveredCount: c.length,
    remittedGross: sum(paid, (x) => x.gross),
    remittedNet: sum(paid, (x) => x.net),
    remittances: paid.length,
    deductions: sum(paid, (x) => x.deductions),
    pending: sum(pending, (x) => x.amount),
    pendingCount: pending.length,
    overdue: sum(overdue, (x) => x.amount),
    overdueCount: overdue.length,
    inProcess: sum(r.filter((x) => x.status !== "REMITTED"), (x) => x.net),
  };
}

/** Whole days between two yyyy-mm-dd dates (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}
