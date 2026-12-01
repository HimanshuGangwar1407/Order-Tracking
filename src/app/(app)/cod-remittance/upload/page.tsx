import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { REMITTANCE_FIELDS } from "@/server/remittance/report";
import { RemittanceUpload } from "./upload-ui";

export const metadata: Metadata = { title: "Upload remittance report" };

/** Where to find each courier's remittance export (none of them has a remittance API). */
const HOW_TO: [string, string][] = [
  ["Shipway", "in the Shipway panel, open the COD remittance section and export the remittance report for the period (the AWB-wise version, if offered)."],
  ["Delhivery", "in Delhivery One, open the COD remittance section and download the remittance report; the AWB-wise file lists the shipments in each payout."],
  ["Ekart", "in the Ekart panel, open the COD remittance section and download the remittance report for the period."],
];

export default async function UploadRemittancePage({ searchParams }: PageProps<"/cod-remittance/upload">) {
  await requirePagePermission("cod.reconcile");
  const sp = await searchParams;
  const courier = typeof sp.courier === "string" && /^[0-9a-f-]{36}$/i.test(sp.courier) ? sp.courier : "";
  const db = await supabaseServer();
  const { data: couriers } = await db.from("couriers").select("id, name, settings").neq("adapter_key", "mock").order("name");
  const saved = Object.fromEntries((couriers ?? []).map((c) => [c.id, Boolean((c.settings as { remittance_mapping?: unknown } | null)?.remittance_mapping)]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Upload remittance report"
        description={
          <>
            Import the COD remittance report exported from the courier&apos;s dashboard (CSV or Excel). The column mapping is saved per courier, so the next upload of the same export is one click.
            Uploading the same report again updates it: nothing is duplicated. <Link href="/cod-remittance" className="text-brand underline">Back to COD &amp; Remittance</Link>
          </>
        }
      />
      <RemittanceUpload couriers={(couriers ?? []).map((c) => ({ id: c.id, name: c.name }))} initialCourier={courier} fields={REMITTANCE_FIELDS.map((f) => ({ key: f.key, label: f.label }))} saved={saved} />
      <Card title="Which file to upload">
        <p className="mb-2 text-sm text-slate-700">Any export with a remittance ID or a UTR on each row works. Menu names differ between accounts.</p>
        <ul className="space-y-2 text-sm text-slate-700">
          {HOW_TO.map(([name, how]) => (
            <li key={name}>
              <strong>{name}:</strong> {how}
            </li>
          ))}
          <li>
            <strong>Parcels booked through Shipway</strong> (even when Delhivery or Ekart carries them) are paid by Shipway: upload them with Shipway as the courier. A shipment is only ever counted in one remittance; if two reports list it, it is flagged for review.
          </li>
        </ul>
      </Card>
    </div>
  );
}
