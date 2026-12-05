"use client";

import { useActionState, useState, useTransition } from "react";
import clsx from "clsx";
import { ResultMessage, type ActionResult } from "@/components/forms";
import { buttonClasses, inputClasses } from "@/components/ui";
import { confirmLinkAction, linkToOrderAction, rebuildAction, rejectLinkAction, resetLinkAction, saveProductMappingAction } from "./data-actions";

/** Confirm / Reject a probable match. */
export function ProbableButtons({ shipmentId, orderId }: { shipmentId: string; orderId: string }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  if (result?.ok) return <span className="text-xs text-green-700">{result.message}</span>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={pending} onClick={() => start(async () => setResult(await confirmLinkAction(shipmentId, orderId)))} className={clsx(buttonClasses.primary, "px-2 py-1 text-xs")}>
        Confirm
      </button>
      <button type="button" disabled={pending} onClick={() => start(async () => setResult(await rejectLinkAction(shipmentId)))} className={clsx(buttonClasses.secondary, "px-2 py-1 text-xs")}>
        Reject
      </button>
      {result && !result.ok ? <span className="text-xs text-red-700">{result.message}</span> : null}
    </div>
  );
}

/** Link an unmatched courier shipment to a Shopify order by number. */
export function LinkForm({ shipmentId }: { shipmentId: string }) {
  const [result, action, pending] = useActionState(linkToOrderAction.bind(null, shipmentId), null);
  if (result?.ok) return <span className="text-xs text-green-700">{result.message}</span>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input name="order" aria-label="Shopify order number" placeholder="#1614" className={clsx(inputClasses, "mt-0 w-24 py-1 text-xs")} />
      <button disabled={pending} className={clsx(buttonClasses.secondary, "px-2 py-1 text-xs")}>
        {pending ? "Linking…" : "Link to Shopify order"}
      </button>
      {result && !result.ok ? <span className="text-xs text-red-700">{result.message}</span> : null}
    </form>
  );
}

/** Undo a manual decision / reject an automatic link. */
export function LinkMenu({ shipmentId, manual }: { shipmentId: string; manual: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  if (result?.ok) return <span className="text-xs text-green-700">{result.message}</span>;
  return manual ? (
    <button type="button" disabled={pending} onClick={() => start(async () => setResult(await resetLinkAction(shipmentId)))} className="text-xs text-brand underline">
      Undo my decision
    </button>
  ) : (
    <button type="button" disabled={pending} onClick={() => start(async () => setResult(await rejectLinkAction(shipmentId)))} className="text-xs text-slate-600 underline">
      Not this order
    </button>
  );
}

/** Map one phone-order product description to one of your products. */
export function MappingForm({ description, current, products }: { description: string; current: string | null; products: { value: string; label: string }[] }) {
  const [result, action, pending] = useActionState(saveProductMappingAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="description" value={description} />
      <select name="product" defaultValue={current ?? ""} aria-label={`Product for ${description}`} className={clsx(inputClasses, "mt-0 w-auto max-w-xs py-1 text-xs")}>
        <option value="">Not mapped</option>
        {products.map((p) => (
          <option key={p.value} value={p.value}>
            {p.label}
          </option>
        ))}
      </select>
      <button disabled={pending} className={clsx(buttonClasses.secondary, "px-2 py-1 text-xs")}>
        {pending ? "Saving…" : "Save"}
      </button>
      {result ? <span className={clsx("text-xs", result.ok ? "text-green-700" : "text-red-700")}>{result.message}</span> : null}
    </form>
  );
}

/** Rebuild analytics data for a date range. */
export function RebuildForm({ from, to }: { from: string; to: string }) {
  const [result, action, pending] = useActionState(rebuildAction, null);
  return (
    <form action={action} className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="text-xs text-slate-500">
          From
          <input type="date" name="from" defaultValue={from} required className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          To
          <input type="date" name="to" defaultValue={to} required className={inputClasses} />
        </label>
        <button disabled={pending} className={buttonClasses.primary}>
          {pending ? "Rebuilding (up to a minute)…" : "Rebuild analytics data"}
        </button>
      </div>
      <ResultMessage result={result} />
    </form>
  );
}
