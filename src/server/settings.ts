import "server-only";
import { cache } from "react";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

export const DEFAULT_COMPANY_NAME = "Order Tracking";
export const DEFAULT_BRAND_COLOR = "#7c3aed"; // purple

export interface AppSettings {
  companyName: string;
  brandColor: string;
  timezone: string;
  logoUrl: string | null;
  logoPath: string | null;
  companyAddress: string | null;
  companyPhone: string | null;
  companyEmail: string | null;
  companyWebsite: string | null;
  gstin: string | null;
  supportEmail: string | null;
  noScanHours: number;
  pollingIntervalMinutes: number;
  defaultSlaDays: number;
  importBackfillDays: number;
  codRemittanceDays: number;
  /** Booking test mode (Settings → Booking): no real bookings while on. */
  testMode: boolean;
}

const COLUMNS =
  "company_name, brand_color, timezone, logo_path, company_address, company_phone, company_email, company_website, gstin, support_email, no_scan_hours, polling_interval_minutes, default_sla_days, import_backfill_days, cod_remittance_days, test_mode";

type Row = {
  company_name: string;
  brand_color: string;
  timezone: string;
  logo_path: string | null;
  company_address: string | null;
  company_phone: string | null;
  company_email: string | null;
  company_website: string | null;
  gstin: string | null;
  support_email: string | null;
  no_scan_hours: number;
  polling_interval_minutes: number;
  default_sla_days: number;
  import_backfill_days: number;
  cod_remittance_days: number;
  test_mode: boolean;
};

export function logoPublicUrl(path: string | null): string | null {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return path && base ? `${base.replace(/\/+$/, "")}/storage/v1/object/public/branding/${path}` : null;
}

export function toSettings(row: Row | null): AppSettings {
  return {
    companyName: row?.company_name || process.env.NEXT_PUBLIC_BRAND_NAME || DEFAULT_COMPANY_NAME,
    brandColor: row?.brand_color || process.env.NEXT_PUBLIC_BRAND_COLOR || DEFAULT_BRAND_COLOR,
    timezone: row?.timezone || "Asia/Kolkata",
    logoPath: row?.logo_path ?? null,
    logoUrl: logoPublicUrl(row?.logo_path ?? null),
    companyAddress: row?.company_address ?? null,
    companyPhone: row?.company_phone ?? null,
    companyEmail: row?.company_email ?? null,
    companyWebsite: row?.company_website ?? null,
    gstin: row?.gstin ?? null,
    supportEmail: row?.support_email ?? null,
    noScanHours: row?.no_scan_hours ?? 48,
    pollingIntervalMinutes: row?.polling_interval_minutes ?? 60,
    defaultSlaDays: row?.default_sla_days ?? 5,
    importBackfillDays: row?.import_backfill_days ?? 90,
    codRemittanceDays: row?.cod_remittance_days ?? 7,
    testMode: row?.test_mode ?? true,
  };
}

/** Settings for the signed-in user's request (RLS: any staff member can read them). */
export const getAppSettings = cache(async (): Promise<AppSettings> => {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("app_settings").select(COLUMNS).maybeSingle();
  return toSettings(data as Row | null);
});

/**
 * Settings for system work and public pages (login, public tracking): read with the secret key.
 * Only ever pass the branding fields of this to a public page.
 */
export const getSystemSettings = cache(async (): Promise<AppSettings> => {
  try {
    const { data } = await supabaseAdmin().from("app_settings").select(COLUMNS).maybeSingle();
    return toSettings(data as Row | null);
  } catch {
    return toSettings(null);
  }
});

export interface PublicBranding {
  companyName: string;
  brandColor: string;
  logoUrl: string | null;
  supportEmail: string | null;
  companyPhone: string | null;
  companyWebsite: string | null;
}

export async function getPublicBranding(): Promise<PublicBranding> {
  const s = await getSystemSettings();
  return {
    companyName: s.companyName,
    brandColor: s.brandColor,
    logoUrl: s.logoUrl,
    supportEmail: s.supportEmail ?? s.companyEmail,
    companyPhone: s.companyPhone,
    companyWebsite: s.companyWebsite,
  };
}
