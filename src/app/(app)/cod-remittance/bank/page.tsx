import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";
import { BANK_FIELDS } from "@/server/remittance/bank";
import { BankUpload } from "./bank-ui";

export const metadata: Metadata = { title: "Match bank statement" };

export default async function BankStatementPage() {
  await requirePagePermission("cod.reconcile");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Match bank statement"
        description={
          <>
            Optional: upload your bank statement (CSV or Excel) to confirm which remittances actually arrived. Remittances are matched by their UTR in the narration or reference column; a credit that differs from the remittance&apos;s net
            amount is shown in red. The statement itself isn&apos;t stored, only the matched date, amount and reference. <Link href="/cod-remittance?tab=remittances" className="text-brand underline">Back to remittances</Link>
          </>
        }
      />
      <BankUpload fields={BANK_FIELDS.map((f) => ({ key: f.key, label: f.label }))} />
    </div>
  );
}
