import "server-only";
import { cache } from "react";
import { supabaseServer } from "@/lib/supabase/server";

export interface AppSettings {
  companyName: string;
  brandColor: string;
  timezone: string;
}

/** Company branding/timezone for the current request (falls back to env defaults). */
export const getAppSettings = cache(async (): Promise<AppSettings> => {
  const fallback: AppSettings = {
    companyName: process.env.NEXT_PUBLIC_BRAND_NAME || "Your Company",
    brandColor: process.env.NEXT_PUBLIC_BRAND_COLOR || "#7c3aed",
    timezone: "UTC",
  };
  const supabase = await supabaseServer();
  const { data } = await supabase.from("app_settings").select("company_name, brand_color, timezone").maybeSingle();
  if (!data) return fallback;
  return { companyName: data.company_name, brandColor: data.brand_color, timezone: data.timezone };
});
