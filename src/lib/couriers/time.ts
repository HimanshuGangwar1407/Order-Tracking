/**
 * Indian couriers often send local times without a timezone ("2025-11-13 07:48:01",
 * "2019-01-09T17:10:42.767", "2025-01-05"). Read them as IST (UTC+05:30) and return ISO 8601 UTC.
 * Values that already carry a zone are respected. Unparseable values are returned unchanged
 * (ingest drops events whose time can't be parsed).
 */
export function parseIndiaTime(value: string): string {
  let iso = value.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) iso = `${iso}T00:00:00`;
  const withZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}+05:30`;
  const ms = Date.parse(withZone);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
}
