"use client";

import { ActionForm, Field, SubmitButton, TextInput } from "@/components/forms";
import { saveRateCardAction } from "./actions";

export function RateCardForm({ courierId, rules, hasCard }: { courierId: string; rules: { cod_percent: number; cod_min: number; fuel_percent: number; gst_percent: number }; hasCard: boolean }) {
  return (
    <ActionForm action={saveRateCardAction.bind(null, courierId)}>
      <Field label={hasCard ? "Replace the slabs (optional)" : "Rate card file"}>
        <input type="file" name="file" aria-label="Rate card file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="block text-sm" required={!hasCard} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="COD charge (%)">
          <TextInput name="cod_percent" type="number" step="0.01" min={0} max={100} defaultValue={rules.cod_percent} />
        </Field>
        <Field label="COD minimum (₹)">
          <TextInput name="cod_min" type="number" step="0.01" min={0} defaultValue={rules.cod_min} />
        </Field>
        <Field label="Fuel surcharge (% of freight)">
          <TextInput name="fuel_percent" type="number" step="0.01" min={0} max={100} defaultValue={rules.fuel_percent} />
        </Field>
        <Field label="GST (%)">
          <TextInput name="gst_percent" type="number" step="0.01" min={0} max={100} defaultValue={rules.gst_percent} />
        </Field>
      </div>
      <SubmitButton>Save rate card</SubmitButton>
    </ActionForm>
  );
}
