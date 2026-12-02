import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Download } from "lucide-react";
import { Card, EmptyState, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { canSeeCosts } from "@/server/analytics/load";
import { getProviders } from "@/server/notify/providers";
import { findReport, parseRange, REPORTS } from "@/server/reports/reports";
import { getAppSettings } from "@/server/settings";
import { ScheduleForm, ScheduleRow } from "./schedule-ui";

export const metadata: Metadata = { title: "Reports" };
export const maxDuration = 60;

const PREVIEW = 100;

export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  const user = await requirePagePermission("reports.read");
  const sp = await searchParams;
  const { data: appRow } = await supabaseAdmin().from("app_settings").select("sales_can_see_costs").maybeSingle();
  const costsOk = canSeeCosts(user.role, appRow?.sales_can_see_costs ?? false);
  const visible = REPORTS.filter((r) => r.restricted !== "analytics" || costsOk);
  const report = visible.find((r) => r.key === (typeof sp.type === "string" ? sp.type : "")) ?? visible[0]!;
  const range = parseRange(sp);
  const settings = await getAppSettings();
  const db = report.restricted === "analytics" ? supabaseAdmin() : await supabaseServer();
  const [{ table, summary }, { data: schedules }] = await Promise.all([
    report.build(db, range, settings.timezone),
    db.from("report_schedules").select("*").order("created_at"),
  ]);
  const qs = (over: Record<string, string>) => new URLSearchParams({ type: report.key, from: range.from, to: range.to, ...over }).toString();
  const isAdmin = can(user.role, "settings.manage");
  const emailReady = getProviders().EMAIL.configured;
  const presets: [string, number][] = [
    ["Today", 0],
    ["7 days", 6],
    ["30 days", 29],
    ["90 days", 89],
  ];
  const today = range.to;

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" description="Pick a report and a period, check the preview, then export to Excel, CSV or PDF, or have it emailed on a schedule." />

      <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="Reports">
          {visible.map((r) => (
            <Link
              key={r.key}
              href={`/reports?${new URLSearchParams({ type: r.key, from: range.from, to: range.to })}`}
              className={clsx("whitespace-nowrap rounded-lg px-3 py-2 text-sm", r.key === report.key ? "bg-brand-50 font-medium text-brand-700" : "text-slate-600 hover:bg-slate-100")}
            >
              {r.title}
            </Link>
          ))}
        </nav>

        <div className="min-w-0 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{report.title}</h2>
            <p className="text-sm text-slate-500">{report.description} Period: shipments created in the selected dates.</p>
          </div>

          <form className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="type" value={report.key} />
            <label className="text-xs text-slate-500">
              From
              <input type="date" name="from" defaultValue={range.from} className={inputClasses} />
            </label>
            <label className="text-xs text-slate-500">
              To
              <input type="date" name="to" defaultValue={range.to} className={inputClasses} />
            </label>
            <button className={buttonClasses.primary}>Show</button>
            <div className="flex flex-wrap gap-1 text-xs">
              {presets.map(([label, back]) => {
                const from = new Date(Date.parse(`${today}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
                return (
                  <Link key={label} href={`/reports?${qs({ from, to: today })}`} className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100">
                    {label}
                  </Link>
                );
              })}
            </div>
            <div className="ml-auto flex items-center gap-2 text-sm">
              <Download className="size-4 text-slate-500" aria-hidden />
              {["xlsx", "csv", "pdf"].map((f) => (
                <a key={f} href={`/api/exports/report?${qs({ format: f })}`} className="text-brand hover:underline">
                  {f === "xlsx" ? "Excel" : f.toUpperCase()}
                </a>
              ))}
            </div>
          </form>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {summary.map((s) => (
              <div key={s.label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                <p className="text-xs text-slate-500">{s.label}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{s.value}</p>
              </div>
            ))}
          </div>

          {table.rows.length ? (
            <Card title={`${table.rows.length} row${table.rows.length === 1 ? "" : "s"}${table.rows.length > PREVIEW ? ` (first ${PREVIEW} shown; exports include all)` : ""}`}>
              <div className="max-h-[32rem] overflow-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="sticky top-0 bg-white text-xs text-slate-500">
                    <tr>
                      {table.columns.map((c) => (
                        <th key={c.key} className={clsx("whitespace-nowrap py-2 pr-4", c.numeric && "text-right")}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {table.rows.slice(0, PREVIEW).map((r, i) => (
                      <tr key={i}>
                        {table.columns.map((c) => (
                          <td key={c.key} className={clsx("whitespace-nowrap py-1.5 pr-4", c.numeric && "text-right tabular-nums")}>
                            {String(c.value(r) ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
            <EmptyState title="Nothing in this period">Pick a longer period, or add shipments: reports fill in as shipments are created and tracked.</EmptyState>
          )}

          <Card title="Scheduled email reports">
            {!emailReady ? (
              <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Email isn&apos;t configured yet: set RESEND_API_KEY and EMAIL_FROM (see Notifications). Schedules are saved and start sending once it is.
              </p>
            ) : null}
            {schedules && schedules.length ? (
              <ul className="mb-4 divide-y divide-slate-100 text-sm">
                {schedules.map((s) => (
                  <ScheduleRow
                    key={s.id}
                    schedule={{
                      id: s.id,
                      title: findReport(s.report_type)?.title ?? s.report_type,
                      format: s.format,
                      frequency: s.frequency,
                      recipients: s.recipients,
                      enabled: s.is_enabled,
                      next: formatDateTime(s.next_run_at, settings.timezone),
                      last: s.last_run_at ? `${formatDateTime(s.last_run_at, settings.timezone)}: ${s.last_status ?? ""}` : null,
                    }}
                    canEdit={isAdmin}
                  />
                ))}
              </ul>
            ) : (
              <p className="mb-4 text-sm text-slate-500">No scheduled reports yet.</p>
            )}
            {isAdmin ? <ScheduleForm reports={REPORTS.map((r) => ({ key: r.key, title: r.title }))} current={report.key} /> : <p className="text-xs text-slate-500">Administrators can schedule reports.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}
