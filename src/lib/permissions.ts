/**
 * Role → permission matrix (mirrors the RLS policies; see docs/ARCHITECTURE.md §4).
 * Used to hide UI and to check server actions. The database (RLS) remains the final authority.
 */
export const ROLES = ["admin", "dispatch", "sales", "management"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin",
  dispatch: "Dispatch / Logistics",
  sales: "Sales / Customer Service",
  management: "Management (view only)",
};

const MATRIX = {
  "shipments.read": ["admin", "dispatch", "sales", "management"],
  "shipments.write": ["admin", "dispatch"],
  "shipments.delete": ["admin"],
  "tracking.refresh": ["admin", "dispatch", "sales"],
  "exceptions.work": ["admin", "dispatch", "sales"],
  "cod.reconcile": ["admin", "dispatch"],
  "couriers.manage": ["admin"],
  "settings.manage": ["admin"],
  "users.manage": ["admin"],
  "audit.read": ["admin", "management"],
  "reports.read": ["admin", "dispatch", "sales", "management"],
  // Analytics: Sales sees sales figures only, unless Settings allows costs (see canSeeCosts).
  "analytics.read": ["admin", "management", "sales"],
  "analytics.costs": ["admin", "management"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof MATRIX;

export function can(role: Role | null | undefined, permission: Permission): boolean {
  return !!role && (MATRIX[permission] as readonly Role[]).includes(role);
}
