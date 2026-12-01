import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";
import { BrandMark } from "@/components/brand";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import Link from "next/link";
import { BookingForm, CompanyForm, DemoDataCard, LogoForm, SlaRules, TrackingForm } from "./settings-forms";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requirePagePermission("settings.manage");
  const db = await supabaseServer();
  const [settings, rules, couriers, demo] = await Promise.all([
    getAppSettings(),
    db.from("sla_rules").select("id, courier_id, country, state, max_transit_days, courier:couriers(name)").order("created_at"),
    db.from("couriers").select("id, name").order("name"),
    db.from("shipments").select("id", { count: "exact", head: true }).eq("is_demo", true),
  ]);
  const timezones = Intl.supportedValuesOf("timeZone");

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Company profile, branding, tracking rules and demo data." />

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Company profile">
          <CompanyForm settings={settings} />
        </Card>

        <div className="space-y-6">
          <Card title="Logo">
            <div className="mb-4 flex items-center gap-3">
              <BrandMark name={settings.companyName} logoUrl={settings.logoUrl} size="lg" />
              <p className="text-sm text-slate-600">
                {settings.logoUrl ? "Shown in the sidebar, on the sign-in page and on the public tracking page." : "No logo yet: the first letter of the company name is shown."}
              </p>
            </div>
            <LogoForm hasLogo={Boolean(settings.logoUrl)} />
          </Card>

          <Card title="Tracking">
            <TrackingForm settings={settings} timezones={timezones} />
          </Card>

          <Card title="Booking (Send a Parcel)">
            <BookingForm testMode={settings.testMode} />
            <p className="mt-4 border-t border-slate-100 pt-3 text-sm">
              <Link href="/settings/pickup-addresses" className="text-brand underline">
                Pickup addresses
              </Link>{" "}
              <span className="text-slate-600">: where couriers collect parcels, and how each address is registered with each courier.</span>
            </p>
          </Card>
        </div>
      </div>

      <Card title="SLA rules (maximum transit days)">
        <SlaRules
          defaultDays={settings.defaultSlaDays}
          rules={(rules.data ?? []).map((r) => ({
            id: r.id,
            courier: r.courier?.name ?? null,
            country: r.country,
            state: r.state,
            days: r.max_transit_days,
          }))}
          couriers={couriers.data ?? []}
        />
      </Card>

      <DemoDataCard count={demo.count ?? 0} />
    </div>
  );
}
