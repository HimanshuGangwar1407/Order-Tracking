import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { createDelhiveryAdapter } from "@/lib/couriers/delhivery/adapter";
import { createConfiguredAdapter } from "@/lib/couriers/registry";
import type { CarrierAdapter } from "@/lib/couriers/types";

type Db = SupabaseClient<Database>;

/**
 * Test mode (Settings → Booking): quotes and PIN checks are always live (read-only, free); the
 * operations that cost money or create things at the courier (booking, pickup, manifest,
 * registering a pickup address) go to the courier's sandbox where one exists, else are simulated.
 *
 * Sandboxes documented: Delhivery staging (https://staging-express.delhivery.com, needs its own
 * token: DELHIVERY_STAGING_API_TOKEN). Shipway and Ekart document none.
 */
export const DELHIVERY_STAGING_URL = "https://staging-express.delhivery.com";

export async function isTestMode(db: Db): Promise<boolean> {
  const { data } = await db.from("app_settings").select("test_mode").maybeSingle();
  return data?.test_mode ?? true;
}

export type WriteMode = { kind: "live"; adapter: CarrierAdapter } | { kind: "sandbox"; adapter: CarrierAdapter; label: string } | { kind: "simulated"; reason: string };

/** Which adapter (if any) a booking-type operation may call. */
export function writeAdapter(adapterKey: string, settings: Record<string, unknown>, testMode: boolean, env: Record<string, string | undefined> = process.env): WriteMode {
  if (!testMode) return { kind: "live", adapter: createConfiguredAdapter(adapterKey, settings, env) };
  if (adapterKey === "delhivery" && env.DELHIVERY_STAGING_API_TOKEN) {
    return {
      kind: "sandbox",
      label: "Delhivery staging",
      adapter: createDelhiveryAdapter({ credentials: { apiToken: env.DELHIVERY_STAGING_API_TOKEN, baseUrl: env.DELHIVERY_STAGING_BASE_URL || DELHIVERY_STAGING_URL }, settings }),
    };
  }
  return { kind: "simulated", reason: adapterKey === "delhivery" ? "test mode: no DELHIVERY_STAGING_API_TOKEN, so nothing is sent to Delhivery" : "test mode: this courier has no sandbox, so nothing is sent to it" };
}
