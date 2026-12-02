"use client";

import { useActionState } from "react";
import clsx from "clsx";
import { ActionForm, ResultMessage, SubmitButton, type ActionResult } from "@/components/forms";
import { inputClasses } from "@/components/ui";
import { saveProductAction, uploadProductsAction } from "../analytics-actions";

export function ProductsUpload() {
  return (
    <ActionForm action={uploadProductsAction}>
      <input type="file" name="file" aria-label="Products file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="block text-sm" required />
      <SubmitButton pendingText="Uploading…">Upload products</SubmitButton>
    </ActionForm>
  );
}

export function ProductRow({ product: p }: { product: { id: string; sku: string; name: string; cost_price: number | null; selling_price: number | null; category: string | null; gst_percent: number | null } }) {
  const [result, action, pending] = useActionState<ActionResult | null, FormData>(saveProductAction, null);
  const form = `p-${p.id}`;
  const cell = clsx(inputClasses, "w-28 py-1");
  return (
    <tr>
      <td className="py-1.5 pr-3">
        <form id={form} action={action}>
          <input type="hidden" name="id" value={p.id} />
        </form>
        <div className="font-medium text-slate-900">{p.name}</div>
        <div className="text-xs text-slate-500">{p.sku}</div>
      </td>
      <td className="py-1.5 pr-3">
        <input form={form} name="cost_price" aria-label={`Cost price of ${p.sku}`} defaultValue={p.cost_price ?? ""} inputMode="decimal" className={clsx(cell, p.cost_price === null && "ring-amber-400")} />
      </td>
      <td className="py-1.5 pr-3">
        <input form={form} name="selling_price" aria-label={`Selling price of ${p.sku}`} defaultValue={p.selling_price ?? ""} inputMode="decimal" className={cell} />
      </td>
      <td className="py-1.5 pr-3">
        <input form={form} name="category" aria-label={`Category of ${p.sku}`} defaultValue={p.category ?? ""} className={clsx(inputClasses, "w-40 py-1")} />
      </td>
      <td className="py-1.5 pr-3">
        <input form={form} name="gst_percent" aria-label={`GST % of ${p.sku}`} defaultValue={p.gst_percent ?? ""} inputMode="decimal" placeholder="default" className={clsx(inputClasses, "w-20 py-1")} />
      </td>
      <td className="py-1.5 text-right">
        <button form={form} type="submit" disabled={pending} className="text-xs text-brand hover:underline">
          {pending ? "Saving…" : "Save"}
        </button>
        {result ? <div className="text-xs"><ResultMessage result={result} /></div> : null}
      </td>
    </tr>
  );
}
