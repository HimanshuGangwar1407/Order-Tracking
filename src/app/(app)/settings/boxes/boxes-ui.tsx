"use client";

import { useActionState, useState, useTransition } from "react";
import clsx from "clsx";
import { buttonClasses, inputClasses } from "@/components/ui";
import { deleteBoxAction, saveBoxAction, type BoxResult } from "./actions";

export interface BoxView {
  id: string;
  name: string;
  length_cm: number;
  width_cm: number;
  height_cm: number;
  sort_order: number;
}

const volumetric = (b: Pick<BoxView, "length_cm" | "width_cm" | "height_cm">) => Math.round(((b.length_cm * b.width_cm * b.height_cm) / 5000) * 100) / 100;

export function BoxForm({ box, onDone }: { box?: BoxView; onDone?: () => void }) {
  const [state, action, pending] = useActionState(async (prev: BoxResult | null, form: FormData) => {
    const r = await saveBoxAction(prev, form);
    if (r.ok) onDone?.();
    return r;
  }, null);
  return (
    <form action={action} className="grid grid-cols-2 gap-2 sm:grid-cols-6 sm:items-end">
      <input type="hidden" name="id" value={box?.id ?? ""} />
      <Field label="Name" name="name" defaultValue={box?.name} className="col-span-2" />
      <Field label="Length (cm)" name="length_cm" defaultValue={box?.length_cm} inputMode="decimal" />
      <Field label="Width (cm)" name="width_cm" defaultValue={box?.width_cm} inputMode="decimal" />
      <Field label="Height (cm)" name="height_cm" defaultValue={box?.height_cm} inputMode="decimal" />
      <input type="hidden" name="sort_order" value={box?.sort_order ?? 0} />
      <button disabled={pending} className={buttonClasses.primary}>
        {pending ? "Saving…" : box ? "Save" : "Add box"}
      </button>
      {state ? <p className={clsx("col-span-full text-sm", state.ok ? "text-green-700" : "text-red-700")}>{state.message}</p> : null}
    </form>
  );
}

export function BoxRow({ box }: { box: BoxView }) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (editing) return <BoxForm box={box} onDone={() => setEditing(false)} />;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <span className="font-medium text-slate-900">{box.name}</span>{" "}
        <span className="text-sm text-slate-600">
          {box.length_cm} × {box.width_cm} × {box.height_cm} cm · volumetric {volumetric(box)} kg
        </span>
        {error ? <p className="text-sm text-red-700">{error}</p> : null}
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={() => setEditing(true)} className={buttonClasses.secondary}>
          Edit
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await deleteBoxAction(box.id);
              if (!r.ok) setError(r.message);
            })
          }
          className={clsx(buttonClasses.secondary, "text-red-700")}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

function Field({ label, className, ...rest }: { label: string; className?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={clsx("block text-sm", className)}>
      <span className="mb-1 block font-medium text-slate-700">{label}</span>
      <input {...rest} className={inputClasses} required />
    </label>
  );
}
