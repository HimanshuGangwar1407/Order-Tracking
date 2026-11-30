"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { ActionForm, Field, ResultMessage, SubmitButton, type ActionResult } from "@/components/forms";
import { inputClasses } from "@/components/ui";
import { addScheduleAction, deleteScheduleAction, runScheduleNowAction, toggleScheduleAction } from "./actions";

export function ScheduleForm({ reports, current }: { reports: { key: string; title: string }[]; current: string }) {
  return (
    <ActionForm action={addScheduleAction} className="rounded-lg border border-slate-200 p-3">
      <div className="grid gap-2 sm:grid-cols-4">
        <Field label="Report">
          <select name="report_type" defaultValue={current} className={inputClasses}>
            {reports.map((r) => (
              <option key={r.key} value={r.key}>
                {r.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="How often" hint="Sent at 08:00: daily covers yesterday, weekly the last 7 days.">
          <select name="frequency" defaultValue="WEEKLY" className={inputClasses}>
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
          </select>
        </Field>
        <Field label="Format">
          <select name="format" defaultValue="xlsx" className={inputClasses}>
            <option value="xlsx">Excel</option>
            <option value="csv">CSV</option>
            <option value="pdf">PDF</option>
          </select>
        </Field>
        <Field label="Email to" hint="Comma-separated">
          <input name="recipients" required placeholder="ops@company.com, owner@company.com" className={inputClasses} />
        </Field>
      </div>
      <SubmitButton variant="secondary">Add schedule</SubmitButton>
    </ActionForm>
  );
}

export function ScheduleRow({
  schedule,
  canEdit,
}: {
  schedule: { id: string; title: string; format: string; frequency: string; recipients: string[]; enabled: boolean; next: string; last: string | null };
  canEdit: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const run = (fn: () => Promise<ActionResult>) => start(async () => setResult(await fn()));
  return (
    <li className={clsx("py-2", !schedule.enabled && "opacity-60")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>{schedule.title}</strong> · {schedule.frequency === "DAILY" ? "daily" : "weekly"} · {schedule.format.toUpperCase()} → {schedule.recipients.join(", ")}
        </span>
        {canEdit ? (
          <span className="flex gap-3 text-xs">
            <button type="button" disabled={pending} className="text-brand hover:underline" onClick={() => run(() => runScheduleNowAction(schedule.id))}>
              {pending ? "Working…" : "Send now"}
            </button>
            <button type="button" disabled={pending} className="text-slate-600 hover:underline" onClick={() => run(() => toggleScheduleAction(schedule.id, !schedule.enabled))}>
              {schedule.enabled ? "Pause" : "Resume"}
            </button>
            <button type="button" disabled={pending} className="text-red-600 hover:underline" onClick={() => window.confirm("Delete this schedule?") && run(() => deleteScheduleAction(schedule.id))}>
              Delete
            </button>
          </span>
        ) : null}
      </div>
      <p className="text-xs text-slate-500">
        Next: {schedule.enabled ? schedule.next : "paused"}
        {schedule.last ? ` · Last: ${schedule.last}` : ""}
      </p>
      {result ? <ResultMessage result={result} /> : null}
    </li>
  );
}
