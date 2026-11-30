// Not marked server-only: used by the run-reports cron with the system client.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { CONTENT_TYPES, exportFilename, isExportFormat, renderTable } from "@/server/exports/formats";
import { getProviders } from "@/server/notify/providers";
import { findReport, type ReportRange } from "./reports";

type Db = SupabaseClient<Database>;

/** Next run at 08:00 India time: tomorrow (daily) or in 7 days (weekly). */
export function nextRunAt(frequency: "DAILY" | "WEEKLY", from: Date): string {
  const ist = new Date(from.getTime() + 5.5 * 3_600_000);
  const next = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + (frequency === "DAILY" ? 1 : 7), 8, 0) - 5.5 * 3_600_000;
  return new Date(next).toISOString();
}

/** The period a scheduled report covers: yesterday (daily) or the last 7 days (weekly). */
export function scheduledRange(frequency: "DAILY" | "WEEKLY", now: Date): ReportRange {
  const d = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  const yesterday = d(now.getTime() - 86_400_000);
  return { from: frequency === "DAILY" ? yesterday : d(now.getTime() - 7 * 86_400_000), to: yesterday };
}

export interface RunResult {
  due: number;
  sent: number;
  failed: number;
}

/** Send every due scheduled report by email (as an attachment), then schedule the next run. */
export async function runDueReports(db: Db, opts: { now?: Date; fetch?: typeof fetch } = {}): Promise<RunResult> {
  const now = opts.now ?? new Date();
  const result: RunResult = { due: 0, sent: 0, failed: 0 };
  const { data: due } = await db.from("report_schedules").select("*").eq("is_enabled", true).lte("next_run_at", now.toISOString()).limit(20);
  const [{ data: settings }] = await Promise.all([db.from("app_settings").select("company_name, timezone").maybeSingle()]);
  const tz = settings?.timezone ?? "Asia/Kolkata";
  const email = getProviders(process.env, opts.fetch).EMAIL;
  for (const s of due ?? []) {
    result.due++;
    let status: string;
    const report = findReport(s.report_type);
    const freq = s.frequency as "DAILY" | "WEEKLY";
    if (!report || !isExportFormat(s.format)) status = "Unknown report or format";
    else if (!email.configured) status = "Not sent: email is not configured (set RESEND_API_KEY and EMAIL_FROM)";
    else {
      try {
        const range = scheduledRange(freq, now);
        const { table, summary } = await report.build(db, range, tz);
        const file = await renderTable(table, s.format);
        const filename = exportFilename(report.title, s.format, now);
        const text = [
          `${report.title} (${range.from} to ${range.to})`,
          "",
          ...summary.map((x) => `${x.label}: ${x.value}`),
          "",
          `${table.rows.length} rows attached as ${s.format.toUpperCase()}.`,
          "",
          `${settings?.company_name ?? "Order Tracking"}: scheduled ${freq.toLowerCase()} report`,
        ].join("\n");
        let failures = 0;
        for (const to of s.recipients) {
          const r = await email.send({ to, subject: `${report.title}: ${range.from === range.to ? range.from : `${range.from} to ${range.to}`}`, text, attachments: [{ filename, content: file, contentType: CONTENT_TYPES[s.format] }] });
          if (!r.ok) failures++;
        }
        status = failures ? `Sent with ${failures} failure${failures === 1 ? "" : "s"}` : `Sent to ${s.recipients.length} recipient${s.recipients.length === 1 ? "" : "s"}`;
        if (failures) result.failed++;
        else result.sent++;
      } catch (e) {
        status = `Failed: ${e instanceof Error ? e.message : String(e)}`;
        result.failed++;
      }
    }
    await db
      .from("report_schedules")
      .update({ last_run_at: now.toISOString(), last_status: status.slice(0, 300), next_run_at: nextRunAt(freq, now) })
      .eq("id", s.id);
  }
  return result;
}
