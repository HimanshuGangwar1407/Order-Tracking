"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { ActionForm, ConfirmAction, Field, SubmitButton, TextInput } from "@/components/forms";
import { Card, inputClasses } from "@/components/ui";
import type { AppSettings } from "@/server/settings";
import {
  addSlaRuleAction,
  deleteSlaRuleAction,
  removeDemoDataAction,
  removeLogoAction,
  saveCompanyAction,
  saveTrackingSettingsAction,
  uploadLogoAction,
} from "./actions";
import { saveAnalyticsSettingsAction } from "./analytics-actions";

export function CompanyForm({ settings }: { settings: AppSettings }) {
  return (
    <ActionForm action={saveCompanyAction}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Company name" className="sm:col-span-2">
          <TextInput name="company_name" defaultValue={settings.companyName} required maxLength={120} />
        </Field>
        <Field label="Address" className="sm:col-span-2">
          <textarea name="company_address" defaultValue={settings.companyAddress ?? ""} rows={2} className={inputClasses} maxLength={500} />
        </Field>
        <Field label="Phone">
          <TextInput name="company_phone" defaultValue={settings.companyPhone ?? ""} inputMode="tel" />
        </Field>
        <Field label="Company email">
          <TextInput name="company_email" type="email" defaultValue={settings.companyEmail ?? ""} />
        </Field>
        <Field label="Support email" hint="Shown to customers on the public tracking page.">
          <TextInput name="support_email" type="email" defaultValue={settings.supportEmail ?? ""} />
        </Field>
        <Field label="Website">
          <TextInput name="company_website" type="url" placeholder="https://" defaultValue={settings.companyWebsite ?? ""} />
        </Field>
        <Field label="GSTIN">
          <TextInput name="gstin" defaultValue={settings.gstin ?? ""} maxLength={15} />
        </Field>
        <Field label="Brand colour" hint="Buttons, links and the public tracking page.">
          <div className="flex items-center gap-2">
            <input type="color" name="brand_color" defaultValue={settings.brandColor} className="h-9 w-14 cursor-pointer rounded border border-slate-300" />
            <span className="text-xs text-slate-500">{settings.brandColor}</span>
          </div>
        </Field>
      </div>
      <SubmitButton>Save company profile</SubmitButton>
    </ActionForm>
  );
}

export function LogoForm({ hasLogo }: { hasLogo: boolean }) {
  return (
    <div className="space-y-3">
      <ActionForm action={uploadLogoAction}>
        <Field label="Upload a logo" hint="PNG, JPG, WebP or SVG, up to 2 MB. A square image works best.">
          <input type="file" name="logo" accept="image/png,image/jpeg,image/webp,image/svg+xml" required className="text-sm" />
        </Field>
        <SubmitButton pendingText="Uploading…">Upload logo</SubmitButton>
      </ActionForm>
      {hasLogo ? <ConfirmAction label="Remove logo" confirmText="Remove the current logo?" run={removeLogoAction} /> : null}
    </div>
  );
}

export function TrackingForm({ settings, timezones }: { settings: AppSettings; timezones: string[] }) {
  return (
    <ActionForm action={saveTrackingSettingsAction}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Time zone" hint="Dates and times are shown in this zone." className="sm:col-span-2">
          <select name="timezone" defaultValue={settings.timezone} className={inputClasses}>
            {timezones.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </Field>
        <Field label="No-scan alert after (hours)" hint="Opens an exception when a moving shipment has no new scan for this long.">
          <TextInput name="no_scan_hours" type="number" min={1} max={720} defaultValue={settings.noScanHours} required />
        </Field>
        <Field label="Polling interval (minutes)" hint="How often in-transit shipments are checked with the courier (out for delivery: twice as often).">
          <TextInput name="polling_interval_minutes" type="number" min={15} max={1440} step={5} defaultValue={settings.pollingIntervalMinutes} required />
        </Field>
        <Field label="Default SLA (days)" hint="Used when no SLA rule below matches.">
          <TextInput name="default_sla_days" type="number" min={1} max={90} defaultValue={settings.defaultSlaDays} required />
        </Field>
        <Field label="Import history (days)" hint="How far back the automatic import reads courier accounts on its first run (Shipway). Raising it later imports the extra days.">
          <TextInput name="import_backfill_days" type="number" min={1} max={365} defaultValue={settings.importBackfillDays} required />
        </Field>
        <Field label="COD remittance cycle (days)" hint="Days from delivery until a courier is expected to remit the COD; later counts as overdue. Each courier can override it on COD & Remittance.">
          <TextInput name="cod_remittance_days" type="number" min={0} max={90} defaultValue={settings.codRemittanceDays} required />
        </Field>
      </div>
      <SubmitButton>Save tracking settings</SubmitButton>
    </ActionForm>
  );
}

interface Rule {
  id: string;
  courier: string | null;
  country: string | null;
  state: string | null;
  days: number;
}

export interface AnalyticsSettingsValues {
  defaultGst: number;
  salesCanSeeCosts: boolean;
  gatewayFeePercent: number;
  gatewayFixedFee: number;
  shopifyFeePercent: number;
  chargesGstPercent: number;
  alertPercent: number;
}

export function AnalyticsSettingsForm({ values: v }: { values: AnalyticsSettingsValues }) {
  return (
    <ActionForm action={saveAnalyticsSettingsAction}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Payment gateway fee (%)" hint="Charged on prepaid orders, e.g. Razorpay's rate.">
          <TextInput name="gateway_fee_percent" type="number" min={0} max={100} step="0.01" defaultValue={v.gatewayFeePercent} required />
        </Field>
        <Field label="Gateway fixed fee (₹ per order)" hint="Added to every prepaid order's gateway fee.">
          <TextInput name="gateway_fixed_fee" type="number" min={0} max={10000} step="0.01" defaultValue={v.gatewayFixedFee} required />
        </Field>
        <Field label="Shopify transaction fee (%)" hint="If your Shopify plan charges one on prepaid orders; else 0.">
          <TextInput name="shopify_fee_percent" type="number" min={0} max={100} step="0.01" defaultValue={v.shopifyFeePercent} required />
        </Field>
        <Field label="GST on charges (%)" hint="Added to courier charges and to gateway / Shopify fees.">
          <TextInput name="charges_gst_percent" type="number" min={0} max={100} step="0.01" defaultValue={v.chargesGstPercent} required />
        </Field>
        <Field label="Delivery cost alert (%)" hint="Orders whose delivery cost is above this % of the selling price are listed in Analytics.">
          <TextInput name="delivery_cost_alert_percent" type="number" min={0} max={1000} step="0.1" defaultValue={v.alertPercent} required />
        </Field>
        <Field label="Default GST rate on sales (%)" hint="Used to work out the GST collected on orders without a Shopify order.">
          <TextInput name="default_gst_percent" type="number" min={0} max={100} step="0.01" defaultValue={v.defaultGst} required />
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="sales_can_see_costs" defaultChecked={v.salesCanSeeCosts} className="mt-0.5 size-4 accent-brand" />
        <span>Sales users may see Analytics (delivery and selling charges). Admin and Management always can.</span>
      </label>
      <SubmitButton>Save analytics settings</SubmitButton>
    </ActionForm>
  );
}

export function SlaRules({ rules, couriers, defaultDays }: { rules: Rule[]; couriers: { id: string; name: string }[]; defaultDays: number }) {
  const [pending, start] = useTransition();
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        A shipment is late (SLA breach) when it isn&apos;t delivered within this many days of dispatch. The most specific rule wins:
        courier + state, then courier, then state or country, then the default ({defaultDays} days).
      </p>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="text-xs text-slate-500">
            <tr>
              <th className="py-2 pr-4">Courier</th>
              <th className="py-2 pr-4">Country</th>
              <th className="py-2 pr-4">State</th>
              <th className="py-2 pr-4">Max days</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rules.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-3 text-slate-500">
                  No rules yet: every shipment uses the default of {defaultDays} days.
                </td>
              </tr>
            ) : (
              rules.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 pr-4">{r.courier ?? "Any"}</td>
                  <td className="py-2 pr-4">{r.country ?? "Any"}</td>
                  <td className="py-2 pr-4">{r.state ?? "Any"}</td>
                  <td className="py-2 pr-4 tabular-nums">{r.days}</td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => start(async () => void (await deleteSlaRuleAction(r.id)))}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label="Delete rule"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <ActionForm action={addSlaRuleAction} className="rounded-lg border border-slate-200 p-3">
        <div className="grid gap-3 sm:grid-cols-5 sm:items-end">
          <Field label="Courier">
            <select name="courier_id" className={inputClasses} defaultValue="">
              <option value="">Any</option>
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Country">
            <TextInput name="country" placeholder="IN" maxLength={2} />
          </Field>
          <Field label="State">
            <TextInput name="state" placeholder="e.g. Kerala" />
          </Field>
          <Field label="Max days">
            <TextInput name="max_transit_days" type="number" min={1} max={90} required />
          </Field>
          <SubmitButton>Add rule</SubmitButton>
        </div>
      </ActionForm>
    </div>
  );
}

export function DemoDataCard({ count }: { count: number }) {
  return (
    <Card title="Demo data">
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          {count > 0
            ? `${count} demo shipments are loaded (with their customers, products, tracking, exceptions and COD records). Removing them deletes only rows marked as demo; your real shipments are never touched.`
            : "No demo data is loaded."}
        </p>
        {count > 0 ? (
          <ConfirmAction
            label="Remove demo data"
            variant="danger"
            confirmText={`This permanently deletes ${count} demo shipments and everything linked to them. Real data is not affected.`}
            typeToConfirm="REMOVE"
            run={removeDemoDataAction}
          />
        ) : null}
      </div>
    </Card>
  );
}
