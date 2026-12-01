"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { Check, Copy, Power, RefreshCw } from "lucide-react";
import { ActionForm, Field, SubmitButton, type ActionResult } from "@/components/forms";
import { buttonClasses, inputClasses } from "@/components/ui";
import type { BookingField } from "@/lib/couriers/booking-fields";
import { importNowAction, saveBookingSettingsAction, setCourierEnabledAction, syncNowAction } from "./actions";

export function ImportNowButton({ courierId, disabled }: { courierId: string; disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <button type="button" disabled={pending || disabled} className={clsx(buttonClasses.primary, "w-fit px-2.5 py-1.5 text-xs")} onClick={() => start(async () => setResult(await importNowAction(courierId)))}>
        <RefreshCw className={clsx("size-3.5", pending && "animate-spin")} aria-hidden /> {pending ? "Importing…" : "Import now"}
      </button>
      {result ? <p className={clsx("max-w-md text-xs [overflow-wrap:anywhere]", result.ok ? "text-emerald-700" : "text-red-600")}>{result.message}</p> : null}
    </div>
  );
}

export function SyncNowButton({ courierId, disabled }: { courierId: string; disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <button type="button" disabled={pending || disabled} className={clsx(buttonClasses.secondary, "px-2.5 py-1.5 text-xs")} onClick={() => start(async () => setResult(await syncNowAction(courierId)))}>
        <RefreshCw className={clsx("size-3.5", pending && "animate-spin")} aria-hidden /> {pending ? "Syncing…" : "Sync now"}
      </button>
      {result ? <p className={clsx("max-w-72 text-xs [overflow-wrap:anywhere] sm:text-right", result.ok ? "text-emerald-700" : "text-red-600")}>{result.message}</p> : null}
    </div>
  );
}

export function EnableToggle({ courierId, enabled }: { courierId: string; enabled: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <button
        type="button"
        disabled={pending}
        className={clsx(buttonClasses.secondary, "px-2.5 py-1.5 text-xs", enabled ? "text-slate-700" : "text-green-700")}
        onClick={() => {
          if (enabled && !window.confirm("Switch this courier off? Its shipments stop being polled and it can't be chosen for new shipments.")) return;
          start(async () => setResult(await setCourierEnabledAction(courierId, !enabled)));
        }}
      >
        <Power className="size-3.5" aria-hidden /> {enabled ? "Switch off" : "Switch on"}
      </button>
      {result && !result.ok ? <p className="max-w-72 text-xs text-red-600">{result.message}</p> : null}
    </div>
  );
}

export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded bg-slate-50 px-2 py-1 text-xs text-slate-700 ring-1 ring-inset ring-slate-200" title={value}>
        {value}
      </code>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            window.prompt(`Copy the ${label}:`, value);
          }
        }}
      >
        {copied ? <Check className="size-4 text-green-600" /> : <Copy className="size-4" />}
      </button>
    </div>
  );
}

export function BookingSettingsForm({ courierId, code, fields, values, extra }: { courierId: string; code: string; fields: BookingField[]; values: Record<string, unknown>; extra: string }) {
  const show = (v: unknown) => (v && typeof v === "object" && "name" in (v as object) ? String((v as { name: unknown }).name) : v === undefined || v === null ? "" : String(v));
  return (
    <ActionForm action={saveBookingSettingsAction.bind(null, courierId, code)}>
      <div className="grid gap-2 sm:grid-cols-2">
        {fields.map((f) => (
          <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`} hint={f.help}>
            {f.type === "select" ? (
              <select name={f.key} defaultValue={show(values[f.key])} className={inputClasses}>
                <option value="">—</option>
                {f.options?.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input name={f.key} type={f.type === "number" ? "number" : "text"} step="any" defaultValue={show(values[f.key])} className={inputClasses} />
            )}
          </Field>
        ))}
      </div>
      <Field label="Advanced: other documented fields (JSON)" hint='Merged into every booking, e.g. {"category_of_goods": "Health"}. Use the courier’s own key names.'>
        <textarea name="extra" rows={2} defaultValue={extra} className={`${inputClasses} font-mono text-xs`} />
      </Field>
      <SubmitButton variant="secondary">Save booking settings</SubmitButton>
    </ActionForm>
  );
}
