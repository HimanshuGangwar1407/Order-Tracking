"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { RefreshCw } from "lucide-react";
import { ActionForm, Field, ResultMessage, SubmitButton, type ActionResult } from "@/components/forms";
import { buttonClasses, inputClasses } from "@/components/ui";
import { addExceptionNoteAction, scanNowAction, updateExceptionAction } from "./actions";

export const RESOLUTION_REASONS = [
  "Delivered after follow-up",
  "Customer reached / address corrected",
  "Re-attempt arranged with the courier",
  "Returned to the warehouse",
  "Courier claim filed and settled",
  "Duplicate / not a real problem",
  "Other",
];

export function ScanNowButton() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" disabled={pending} className={buttonClasses.secondary} onClick={() => start(async () => setResult(await scanNowAction()))}>
        <RefreshCw className={clsx("size-4", pending && "animate-spin")} aria-hidden /> {pending ? "Scanning…" : "Scan now"}
      </button>
      {result ? <p className={clsx("max-w-xs text-right text-xs", result.ok ? "text-slate-600" : "text-red-600")}>{result.message}</p> : null}
    </div>
  );
}

export function ExceptionEditor({
  exception,
  people,
  meId,
  canWork,
  notes,
}: {
  exception: { id: string; status: string; priority: string; assignee_id: string | null; follow_up: string; resolution_reason: string; resolution_note: string };
  people: { id: string; name: string }[];
  meId: string;
  canWork: boolean;
  notes: { id: string; body: string; author: string; when: string }[];
}) {
  const [status, setStatus] = useState(exception.status);
  return (
    <div className="space-y-4">
      {canWork ? (
        <ActionForm action={updateExceptionAction.bind(null, exception.id)} className="rounded-lg border border-slate-200 p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Status">
              <select name="status" value={status} onChange={(e) => setStatus(e.target.value)} className={inputClasses}>
                <option value="OPEN">Open</option>
                <option value="IN_PROGRESS">In progress</option>
                <option value="RESOLVED">Resolved</option>
              </select>
            </Field>
            <Field label="Priority">
              <select name="priority" defaultValue={exception.priority} className={inputClasses}>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>
            </Field>
            <Field label="Assigned to">
              <select name="assignee_id" defaultValue={exception.assignee_id ?? ""} className={inputClasses}>
                <option value="">Unassigned</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id === meId ? `${p.name} (me)` : p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Follow up on">
              <input type="date" name="follow_up_at" defaultValue={exception.follow_up} className={inputClasses} />
            </Field>
          </div>
          {status === "RESOLVED" ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Resolution reason">
                <select name="resolution_reason" defaultValue={exception.resolution_reason || ""} required className={inputClasses}>
                  <option value="" disabled>
                    Choose…
                  </option>
                  {[...new Set([...RESOLUTION_REASONS, ...(exception.resolution_reason ? [exception.resolution_reason] : [])])].map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Resolution note">
                <input name="resolution_note" defaultValue={exception.resolution_note} className={inputClasses} maxLength={2000} />
              </Field>
            </div>
          ) : null}
          <SubmitButton>{status === "RESOLVED" ? "Resolve" : "Save"}</SubmitButton>
        </ActionForm>
      ) : (
        <ResultMessage result={{ ok: true, message: "View only: your role can't change exceptions." }} />
      )}

      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-900">Notes</h3>
        {notes.length ? (
          <ul className="mb-3 space-y-2">
            {notes.map((n) => (
              <li key={n.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <p className="whitespace-pre-wrap text-slate-800">{n.body}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {n.author} · {n.when}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-3 text-sm text-slate-500">No notes yet.</p>
        )}
        {canWork ? (
          <ActionForm action={addExceptionNoteAction.bind(null, exception.id)}>
            <textarea name="body" rows={2} required maxLength={5000} placeholder="What did you do / what's next?" className={inputClasses} />
            <SubmitButton variant="secondary" pendingText="Adding…">
              Add note
            </SubmitButton>
          </ActionForm>
        ) : null}
      </div>
    </div>
  );
}
