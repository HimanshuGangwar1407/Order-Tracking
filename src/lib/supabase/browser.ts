"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "./database.types";
import { publicEnv } from "../env";

let client: ReturnType<typeof createBrowserClient<Database>> | undefined;

/** Browser client (publishable key + user session cookie). RLS applies. */
export function supabaseBrowser() {
  const env = publicEnv();
  client ??= createBrowserClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  return client;
}
