import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";
import { BrandMark } from "@/components/brand";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import Link from "next/link";
import { AnalyticsSettingsForm, CompanyForm, DemoDataCard, LogoForm, SlaRules, TrackingForm } from "./settings-forms";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requirePagePermission("settings.manage");
  const db = await supabaseServer();
  const [settings, rules, couriers, demo, analytics] = await Promise.all([
    getAppSettings(),
    db.from("sla_rules").select("id, courier_id, country, state, max_transit_days, courier:couriers(name)").order("created_at"),
    db.from("couriers").select("id, name").order("name"),
    db.from("shipments").select("id", { count: "exact", head: true }).eq("is_demo", true),
    db.from("app_settings").select("default_gst_percent, sales_can_see_costs, gateway_fee_percent, gateway_fixed_fee, shopify_fee_percent, charges_gst_percent, delivery_cost_alert_percent").maybeSingle(),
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

          <div id="analytics" className="scroll-mt-20">
            <Card title="Analytics: selling charges">
              <AnalyticsSettingsForm
                values={{
                  defaultGst: Number(analytics.data?.default_gst_percent ?? 18),
                  salesCanSeeCosts: Boolean(analytics.data?.sales_can_see_costs),
                  gatewayFeePercent: Number(analytics.data?.gateway_fee_percent ?? 0),
                  gatewayFixedFee: Number(analytics.data?.gateway_fixed_fee ?? 0),
                  shopifyFeePercent: Number(analytics.data?.shopify_fee_percent ?? 0),
                  chargesGstPercent: Number(analytics.data?.charges_gst_percent ?? 18),
                  alertPercent: Number(analytics.data?.delivery_cost_alert_percent ?? 15),
                }}
              />
            </Card>
          </div>

          <Card title="Send a Parcel">
            <p className="text-sm">
              <Link href="/settings/pickup-addresses" className="text-brand underline">
                Pickup addresses
              </Link>{" "}
              <span className="text-slate-600">: where couriers collect parcels, and how each address is registered with each courier.</span>
            </p>
            <p className="mt-2 text-sm">
              <Link href="/settings/boxes" className="text-brand underline">
                Boxes
              </Link>{" "}
              <span className="text-slate-600">: saved box sizes (Small, Medium, Large…) for the volumetric weight.</span>
            </p>
          </Card>

          <Card title="Integrations">
            <p className="text-sm">
              <Link href="/settings/integrations/shopify" className="text-brand underline">
                Shopify
              </Link>{" "}
              <span className="text-slate-600">: import orders and customers from your store, and send tracking back to Shopify. Connection status, Sync now and the sync log.</span>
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
