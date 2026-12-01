"use client";

import { useActionState, useState, useTransition, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import clsx from "clsx";
import { buttonClasses, inputClasses } from "@/components/ui";

/** Result of a server action used with a form. */
export interface ActionResult {
  ok: boolean;
  message: string;
}

export function SubmitButton({ children, pendingText, variant = "primary", className }: { children: ReactNode; pendingText?: string; variant?: "primary" | "secondary" | "danger"; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={clsx(variant === "danger" ? dangerButton : buttonClasses[variant], className)}>
      {pending ? (pendingText ?? "Saving…") : children}
    </button>
  );
}

export const dangerButton =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-red-700 disabled:opacity-60";

export function ResultMessage({ result }: { result: ActionResult | null | undefined }) {
  if (!result?.message) return null;
  return (
    <p role="status" className={clsx("rounded-lg px-3 py-2 text-sm", result.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>
      {result.message}
    </p>
  );
}

/** A form bound to a server action `(prev, formData) => ActionResult`, showing its result. */
export function ActionForm({
  action,
  children,
  className,
}: {
  action: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
  children: ReactNode;
  className?: string;
}) {
  const [result, formAction] = useActionState(async (prev: ActionResult | null, form: FormData) => action(prev, form), null);
  return (
    <form action={formAction} className={clsx("space-y-3", className)}>
      {children}
      <ResultMessage result={result} />
    </form>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx("block text-sm", className)}>
      <span className="mb-1 block font-medium text-slate-700">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-slate-500">{hint}</span> : null}
    </label>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={clsx(inputClasses, props.className)} />;
}

/**
 * A button that runs an action after confirmation. With `typeToConfirm`, the user must type that
 * word (for destructive actions such as removing demo data).
 */
export function ConfirmAction({
  label,
  confirmText,
  typeToConfirm,
  run,
  variant = "secondary",
  className,
}: {
  label: ReactNode;
  confirmText: string;
  typeToConfirm?: string;
  run: () => Promise<ActionResult>;
  variant?: "primary" | "secondary" | "danger";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, start] = useTransition();
  const cls = variant === "danger" ? dangerButton : buttonClasses[variant];

  if (!open) {
    return (
      <div className={clsx("space-y-2", className)}>
        <button type="button" className={cls} onClick={() => (setOpen(true), setResult(null))}>
          {label}
        </button>
        <ResultMessage result={result} />
      </div>
    );
  }
  return (
    <div className={clsx("space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3", className)} role="alertdialog" aria-label="Confirm">
      <p className="text-sm text-slate-700">{confirmText}</p>
      {typeToConfirm ? (
        <label className="block text-sm">
          <span className="mb-1 block text-slate-600">
            Type <strong>{typeToConfirm}</strong> to confirm
          </span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} className={inputClasses} autoFocus />
        </label>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          className={cls}
          disabled={pending || (typeToConfirm ? typed !== typeToConfirm : false)}
          onClick={() =>
            start(async () => {
              const r = await run();
              setResult(r);
              setOpen(false);
              setTyped("");
            })
          }
        >
          {pending ? "Working…" : "Confirm"}
        </button>
        <button type="button" className={buttonClasses.secondary} onClick={() => (setOpen(false), setTyped(""))} disabled={pending}>
          Cancel
        </button>
      </div>
    </div>
  );
}
