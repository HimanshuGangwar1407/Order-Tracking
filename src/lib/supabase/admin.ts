import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { publicEnv } from "../env";
import { serverEnv } from "../env.server";

export type AdminClient = ReturnType<typeof createClient<Database>>;

let client: AdminClient | undefined;

/**
 * Secret-key client. BYPASSES RLS. Only for system work (polling, webhooks, cron, seed,
 * public tracking lookups) and for admin operations after `requireRole('admin')`.
 * Never import from client components (enforced by `server-only`).
 */
export function supabaseAdmin(): AdminClient {
  client ??= createClient<Database>(publicEnv().NEXT_PUBLIC_SUPABASE_URL, serverEnv().SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
