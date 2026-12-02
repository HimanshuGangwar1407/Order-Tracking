/** Number formats for Analytics (shared by server pages and client charts). */
export type Formatter = "inr" | "int" | "pct";

export const fmt = (v: number | null | undefined, f: Formatter): string => {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  if (f === "pct") return `${v.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
  if (f === "int") return Math.round(v).toLocaleString("en-IN");
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
};
