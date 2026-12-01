/** Fields that changed between an audit row's `before` and `after` (ignoring bookkeeping fields). */
const IGNORED = new Set(["updated_at", "created_at", "next_poll_at", "poll_error_count"]);

export interface FieldChange {
  field: string;
  from: string;
  to: string;
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "object") return JSON.stringify(v).slice(0, 80);
  return String(v).slice(0, 80);
}

export function auditChanges(before: unknown, after: unknown, limit = 6): FieldChange[] {
  const b = (before && typeof before === "object" ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === "object" ? after : {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !IGNORED.has(k) && k !== "id");
  const out: FieldChange[] = [];
  for (const k of keys) {
    if (JSON.stringify(b[k]) === JSON.stringify(a[k])) continue;
    out.push({ field: k, from: show(b[k]), to: show(a[k]) });
    if (out.length >= limit) break;
  }
  return out;
}

/** "insert" on shipments → "Created shipment", plus app actions like "user.invite". */
export function describeAction(action: string, entity: string): string {
  const noun = entity.replace(/_/g, " ").replace(/s$/, "");
  if (action === "insert") return `Created ${noun}`;
  if (action === "update") return `Updated ${noun}`;
  if (action === "delete") return `Deleted ${noun}`;
  return action.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
