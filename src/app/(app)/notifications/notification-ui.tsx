"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { ActionForm, ResultMessage, SubmitButton, type ActionResult } from "@/components/forms";
import { inputClasses } from "@/components/ui";
import { saveInternalRecipientsAction, saveTemplateAction, sendTestAction, setRuleAction } from "./actions";

export function RuleToggle({ ruleId, enabled, label, warn }: { ruleId: string; enabled: boolean; label: string; warn: boolean }) {
  const [on, setOn] = useState(enabled);
  const [pending, start] = useTransition();
  return (
    <label className={clsx("inline-flex cursor-pointer items-center", pending && "opacity-50")} title={warn && on ? "On, but this channel isn't configured: messages are skipped" : label}>
      <input
        type="checkbox"
        checked={on}
        aria-label={label}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.checked;
          setOn(next);
          start(async () => {
            const r = await setRuleAction(ruleId, next);
            if (!r.ok) setOn(!next);
          });
        }}
        className={clsx("size-4", warn ? "accent-slate-400" : "accent-brand")}
      />
    </label>
  );
}

export function RecipientsForm({ channel, label, value, placeholder }: { channel: "EMAIL" | "SMS" | "WHATSAPP"; label: string; value: string; placeholder: string }) {
  return (
    <ActionForm action={saveInternalRecipientsAction.bind(null, channel)}>
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-slate-700">{label}</span>
        <textarea name="recipients" rows={2} defaultValue={value} placeholder={placeholder} className={inputClasses} />
      </label>
      <SubmitButton variant="secondary">Save {label.toLowerCase()} recipients</SubmitButton>
    </ActionForm>
  );
}

export function TemplateEditor({ template, label, canTest }: { template: { id: string; channel: string; subject: string; body: string; active: boolean }; label: string; canTest: boolean }) {
  const [pending, start] = useTransition();
  const [test, setTest] = useState<ActionResult | null>(null);
  return (
    <ActionForm action={saveTemplateAction.bind(null, template.id)} className="rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-900">{label}</span>
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" name="is_active" defaultChecked={template.active} className="size-3.5 accent-brand" /> Active
        </label>
      </div>
      {template.channel === "EMAIL" ? <input name="subject" defaultValue={template.subject} placeholder="Subject" className={inputClasses} maxLength={300} /> : null}
      <textarea name="body" defaultValue={template.body} rows={template.channel === "EMAIL" ? 6 : 3} className={`${inputClasses} text-xs`} maxLength={5000} required />
      {template.channel === "SMS" ? <p className="text-xs text-slate-500">Keep SMS under 160 characters (placeholders expand).</p> : null}
      <div className="flex items-center gap-3">
        <SubmitButton variant="secondary">Save</SubmitButton>
        {canTest ? (
          <button type="button" disabled={pending} className="text-xs text-brand hover:underline" onClick={() => start(async () => setTest(await sendTestAction(template.id)))}>
            {pending ? "Sending…" : "Send me a test"}
          </button>
        ) : null}
      </div>
      {test ? <ResultMessage result={test} /> : null}
    </ActionForm>
  );
}
