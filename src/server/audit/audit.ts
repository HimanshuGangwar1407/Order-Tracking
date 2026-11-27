import "server-only";
import type { AdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";

export interface AuditEntry {
  actorId: string | null;
  actorType?: "user" | "api_key" | "system" | "courier";
  action: string;
  entity: string;
  entityId?: string | null;
  meta?: Json;
}

/**
 * Explicit audit entry for actions that don't go through a user-session DB write
 * (secret-key operations on a user's behalf, logins, exports, credential tests...).
 * Row-level changes made with the user's session are audited by DB triggers automatically.
 * Never throws: failing to audit must not break the user's action, but it is logged.
 */
export async function audit(db: AdminClient, entry: AuditEntry): Promise<void> {
  const { error } = await db.from("audit_log").insert({
    actor_id: entry.actorId,
    actor_type: entry.actorType ?? (entry.actorId ? "user" : "system"),
    action: entry.action,
    entity: entry.entity,
    entity_id: entry.entityId ?? null,
    meta: entry.meta ?? null,
  });
  if (error) console.error("[audit] failed to write audit entry", entry.action, error.message);
}
