/** Formatting helpers. All timestamps are stored in UTC and shown in the company timezone. */

export function formatDateTime(iso: string | null | undefined, timeZone = "UTC"): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatDate(iso: string | null | undefined, timeZone = "UTC"): string {
  if (!iso) return "—";
  // Plain dates (YYYY-MM-DD, e.g. EDD) have no time zone: format them as-is.
  const isPlainDate = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: isPlainDate ? "UTC" : timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(isPlainDate ? `${iso}T00:00:00Z` : iso));
}

export function formatTime(iso: string, timeZone = "UTC"): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function formatMoney(amount: number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined) return "—";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(amount);
}

const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });
export function countryName(code: string): string {
  try {
    return REGION_NAMES.of(code) ?? code;
  } catch {
    return code;
  }
}
