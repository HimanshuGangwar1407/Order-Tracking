import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, FileSpreadsheet } from "lucide-react";
import { Card, PageHeader } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";
import { courierChoices } from "@/server/shipments/couriers";
import { IMPORT_COLUMNS } from "@/server/shipments/import";
import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Import shipments" };
export const maxDuration = 60;

export default async function ImportPage() {
  await requirePagePermission("shipments.write");
  const couriers = await courierChoices();
  return (
    <div className="space-y-6">
      <div>
        <Link href="/shipments" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="size-4" aria-hidden /> Shipments
        </Link>
        <PageHeader title="Import shipments" description="Upload a CSV or Excel file. You'll see every row checked before anything is saved." />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <ImportForm canBookWith={couriers.filter((c) => c.canBook).map((c) => c.name)} />
        <Card title="Template">
          <div className="space-y-3 text-sm text-slate-600">
            <p>Start from the template so the columns match. One row per product; rows with the same order number become one shipment.</p>
            <div className="flex flex-wrap gap-2">
              <a href="/api/templates/shipments?format=xlsx" className="inline-flex items-center gap-1.5 text-brand hover:underline">
                <FileSpreadsheet className="size-4" aria-hidden /> Excel template
              </a>
              <a href="/api/templates/shipments?format=csv" className="inline-flex items-center gap-1.5 text-brand hover:underline">
                <FileSpreadsheet className="size-4" aria-hidden /> CSV template
              </a>
            </div>
            <ul className="space-y-1 text-xs">
              {IMPORT_COLUMNS.map((c) => (
                <li key={c.key}>
                  <strong className="text-slate-800">{c.label}</strong>
                  {c.required ? " (required)" : ""}
                  {c.help ? `: ${c.help}` : ""}
                </li>
              ))}
            </ul>
            <p className="text-xs">
              Only have tracking IDs? Use{" "}
              <Link href="/shipments/new?tab=awb" className="text-brand underline">
                Add by tracking ID
              </Link>
              .
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
