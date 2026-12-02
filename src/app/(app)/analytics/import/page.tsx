import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { CHARGE_FIELDS } from "@/server/analytics/charges-report";
import { ChargesUpload, SalesUpload } from "./import-ui";

export const metadata: Metadata = { title: "Import charges and sales" };

const SALES_TEMPLATE = "order_no,date,customer,state,city,pin,payment,sku,product,category,qty,value,cost\nINV-1001,2026-11-15,Shop A,Delhi,New Delhi,110001,Prepaid,VIT-C,Vitamin C 500mg,Vitamins,3,1497,360\n";

export default async function AnalyticsImportPage() {
  await requirePagePermission("settings.manage");
  const db = await supabaseServer();
  const [{ data: couriers }, { data: app }] = await Promise.all([db.from("couriers").select("id, name").neq("adapter_key", "mock").order("name"), db.from("app_settings").select("default_gst_percent").maybeSingle()]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Import charges and sales"
        description={
          <>
            Actual courier charges make shipping costs and profit exact (they replace quoted and estimated figures). <Link href="/analytics" className="text-brand underline">Back to Analytics</Link>
          </>
        }
      />
      <Card title="Courier charges / invoice report (actual charges, per AWB)">
        <p className="mb-3 text-sm text-slate-600">
          None of Shipway, Delhivery or Ekart offers an API for actual charges, invoices or weight-discrepancy charges: export the AWB-wise charges or invoice report from the courier&apos;s panel and upload it here. Upload the same report again to
          update it. Remittance reports with per-AWB deductions (COD &amp; Remittance) are also used as actual charges.
        </p>
        <ChargesUpload couriers={couriers ?? []} fields={CHARGE_FIELDS.map((f) => ({ key: f.key, label: f.label }))} />
      </Card>
      <Card title="Sales from another system (orders not shipped through these couriers)">
        <p className="mb-3 text-sm text-slate-600">
          E.g. exported from your accounting / billing software. Columns: order_no (or invoice no.), date, value (required); customer, state, city, pin, payment, sku, product, category, qty, cost (optional). One row per order line.{" "}
          <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(SALES_TEMPLATE)}`} download="sales-template.csv" className="text-brand underline">
            Download the template
          </a>
        </p>
        <SalesUpload defaultGst={Number(app?.default_gst_percent ?? 18)} />
      </Card>
    </div>
  );
}
