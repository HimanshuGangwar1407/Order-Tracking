"use client";

import { useTransition } from "react";
import { ActionForm, Field, SubmitButton, TextInput } from "@/components/forms";
import { deleteCostAction, saveCostAction } from "../analytics-actions";

export function CostForm({ categories }: { categories: string[] }) {
  const thisMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7);
  return (
    <ActionForm action={saveCostAction}>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Month">
          <TextInput type="month" name="month" defaultValue={thisMonth} required />
        </Field>
        <Field label="Category">
          <TextInput name="category" list="cost-categories" required maxLength={60} />
          <datalist id="cost-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Field label="Amount (₹)">
          <TextInput name="amount" type="number" min={0} step="0.01" required />
        </Field>
        <Field label="Note">
          <TextInput name="note" maxLength={300} />
        </Field>
      </div>
      <SubmitButton>Save cost</SubmitButton>
      <p className="text-xs text-slate-500">Saving the same month and category again replaces the amount.</p>
    </ActionForm>
  );
}

export function DeleteCostButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} onClick={() => start(async () => void (await deleteCostAction(id)))} className="text-xs text-red-600 hover:underline">
      {pending ? "…" : "Delete"}
    </button>
  );
}
