import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, PageHeader } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { IMPORT_METHODS } from "@/server/imports/run";
import { REPORT_FIELDS, type ReportMapping } from "@/server/imports/report";
import { ReportUpload } from "./report-upload";

export const metadata: Metadata = { title: "Upload courier report" };
export const maxDuration = 60;

const HOW_TO_EXPORT: Record<string, string> = {
  delhivery: "Delhivery One → Shipments (or Reports) → choose the date range → Download / Export (CSV or Excel).",
  ekart: "Ekart panel → Shipments / Orders → filter the dates → Export (CSV or Excel).",
  shipway: "Shipway → Orders → filter the dates → Export (CSV or Excel). Shipway also imports automatically.",
};

export default async function CourierReportPage({ params }: PageProps<"/couriers/[id]/report">) {
  await requirePagePermission("shipments.write");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await supabaseServer();
  const { data: courier } = await db.from("couriers").select("id, code, name, adapter_key, settings").eq("id", id).maybeSingle();
  if (!courier) notFound();
  const saved = ((courier.settings ?? {}) as { report_mapping?: ReportMapping }).report_mapping ?? null;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/couriers" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="size-4" aria-hidden /> Couriers
        </Link>
        <PageHeader
          title={`Import ${courier.name} shipments from a report`}
          description="Upload the shipment report you export from the courier's panel. Every row with an AWB becomes a shipment (or updates the existing one: nothing is duplicated), and its tracking is fetched from the courier."
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <ReportUpload courierId={courier.id} fields={REPORT_FIELDS.map((f) => ({ key: f.key, label: f.label, required: "required" in f && f.required === true }))} hasSaved={Boolean(saved)} />
        <Card title="How to get the report">
          <div className="space-y-3 text-sm text-slate-600">
            <p>{HOW_TO_EXPORT[courier.adapter_key] ?? "Export the shipment list from the courier's panel as CSV or Excel."}</p>
            <p>The first time, check the column mapping; it is saved for {courier.name}, so later uploads of the same export are one click.</p>
            {IMPORT_METHODS[courier.adapter_key] ? <p className="text-xs text-slate-500">{IMPORT_METHODS[courier.adapter_key]!.summary}</p> : null}
            {saved ? <p className="text-xs text-green-700">A column mapping is saved for {courier.name}.</p> : null}
          </div>
        </Card>
      </div>
    </div>
  );
}
