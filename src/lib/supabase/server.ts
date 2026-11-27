import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "./database.types";
import { publicEnv } from "../env";

/**
 * Per-request server client acting as the signed-in user (RLS applies).
 * Use this for everything a user does. Create a new one per request.
 */
export async function supabaseServer() {
  // Read cookies first: it marks the route as dynamic (per-request), so the build never tries
  // to prerender user pages and never needs Supabase credentials at build time.
  const cookieStore = await cookies();
  const env = publicEnv();
  return createServerClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component, where cookies are read-only. The proxy refreshes
          // the session on every navigation, so this is safe to ignore.
        }
      },
    },
  });
}
