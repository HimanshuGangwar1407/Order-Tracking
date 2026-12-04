import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { CHARGE_FIELDS } from "@/server/analytics/charges-report";
import { ChargesUpload } from "./import-ui";

export const metadata: Metadata = { title: "Import courier charges" };

export default async function AnalyticsImportPage() {
  await requirePagePermission("settings.manage");
  const db = await supabaseServer();
  const { data: couriers } = await db.from("couriers").select("id, name").neq("adapter_key", "mock").order("name");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Import courier charges"
        description={
          <>
            Actual billed courier charges make the delivery analytics exact: they replace the rate quoted at booking and estimated figures. <Link href="/analytics" className="text-brand underline">Back to Analytics</Link>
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
    </div>
  );
}
