"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ResultMessage, type ActionResult } from "@/components/forms";
import { buttonClasses, inputClasses } from "@/components/ui";
import { bulkCodAction, reconcileNowAction, setRemittanceDaysAction, syncCourierCodAction } from "./actions";

function useAction() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const run = (fn: () => Promise<ActionResult>) => start(async () => setResult(await fn()));
  return { pending, result, run };
}

/** "Import remittances now" for one courier (no remittance API: updates COD status and checks). */
export function SyncCourierButton({ courierId, label = "Import remittances now" }: { courierId: string; label?: string }) {
  const { pending, result, run } = useAction();
  return (
    <div className="space-y-1">
      <button type="button" disabled={pending} onClick={() => run(() => syncCourierCodAction(courierId))} className={clsx(buttonClasses.secondary, "py-1 text-xs")}>
        {pending ? "Updating…" : label}
      </button>
      {result ? <div className="max-w-xs text-xs"><ResultMessage result={result} /></div> : null}
    </div>
  );
}

export function ReconcileNowButton() {
  const { pending, result, run } = useAction();
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" disabled={pending} onClick={() => run(reconcileNowAction)} className={buttonClasses.secondary}>
        {pending ? "Reconciling…" : "Reconcile now"}
      </button>
      {result ? <div className="max-w-sm text-xs"><ResultMessage result={result} /></div> : null}
    </div>
  );
}

/** Courier remittance cycle (days after delivery). Empty = app default. */
export function RemittanceDaysInput({ courierId, value, fallback }: { courierId: string; value: number | null; fallback: number }) {
  const [v, setV] = useState(value === null ? "" : String(value));
  const { pending, result, run } = useAction();
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setRemittanceDaysAction(courierId, v.trim() === "" ? null : Number(v)));
      }}
    >
      <input aria-label="Remittance cycle in days" inputMode="numeric" value={v} placeholder={String(fallback)} onChange={(e) => setV(e.target.value.replace(/\D/g, "").slice(0, 2))} className={clsx(inputClasses, "w-14 py-1 text-xs")} />
      <button type="submit" disabled={pending} className="text-xs text-brand hover:underline">
        {pending ? "…" : "Save"}
      </button>
      {result && !result.ok ? <span className="text-xs text-red-700">{result.message}</span> : result?.ok ? <span className="text-xs text-green-700">Saved</span> : null}
    </form>
  );
}

export interface PendingRow {
  id: string;
  shipmentId: string;
  awb: string;
  orderNo: string;
  courier: string;
  amount: string;
  delivered: string;
  expected: string;
  daysPending: number | null;
  overdueDays: number | null;
}

/** Delivered COD not yet remitted. Overdue rows in red. Reconcilers can mark rows manually. */
export function PendingCodTable({ rows, canEdit }: { rows: PendingRow[]; canEdit: boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [ref, setRef] = useState("");
  const { pending, result, run } = useAction();
  const all = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const act = (status: "REMITTED" | "DISPUTED") =>
    run(async () => {
      const r = await bulkCodAction([...selected], status, ref);
      if (r.ok) setSelected(new Set());
      return r;
    });
  return (
    <div className="space-y-2">
      {canEdit && selected.size ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-100 bg-brand-50/60 p-2 text-sm">
          <strong className="px-1">{selected.size} selected</strong>
          <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="UTR / remittance ref." aria-label="UTR or remittance reference" className={clsx(inputClasses, "w-52 py-1.5")} />
          <button type="button" disabled={pending} className={clsx(buttonClasses.primary, "py-1.5")} onClick={() => act("REMITTED")}>
            Mark remitted manually
          </button>
          <button type="button" disabled={pending} className={clsx(buttonClasses.secondary, "py-1.5 text-red-700")} onClick={() => act("DISPUTED")}>
            Mark disputed
          </button>
        </div>
      ) : null}
      {result ? <ResultMessage result={result} /> : null}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              {canEdit ? (
                <th className="w-8 px-3 py-2">
                  <input type="checkbox" checked={all} aria-label="Select all" onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))} className="size-4 accent-brand" />
                </th>
              ) : null}
              <th className="px-3 py-2">AWB / order</th>
              <th className="px-3 py-2">Courier</th>
              <th className="px-3 py-2 text-right">COD amount</th>
              <th className="px-3 py-2">Delivered</th>
              <th className="px-3 py-2">Expected by</th>
              <th className="px-3 py-2 text-right">Days pending</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className={clsx(selected.has(r.id) && "bg-brand-50/40", r.overdueDays !== null && "bg-red-50/60")}>
                {canEdit ? (
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={selected.has(r.id)}
                      aria-label={`Select ${r.awb}`}
                      onChange={() =>
                        setSelected((p) => {
                          const n = new Set(p);
                          if (n.has(r.id)) n.delete(r.id);
                          else n.add(r.id);
                          return n;
                        })
                      }
                      className="size-4 accent-brand"
                    />
                  </td>
                ) : null}
                <td className="px-3 py-2">
                  <Link href={`/shipments/${r.shipmentId}`} className="font-medium text-brand-700 hover:underline">
                    {r.awb}
                  </Link>
                  <div className="text-xs text-slate-500">{r.orderNo}</div>
                </td>
                <td className="px-3 py-2">{r.courier}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.amount}</td>
                <td className="px-3 py-2 text-xs">{r.delivered}</td>
                <td className={clsx("px-3 py-2 text-xs", r.overdueDays !== null && "font-medium text-red-700")}>
                  {r.expected}
                  {r.overdueDays !== null ? ` · ${r.overdueDays} day${r.overdueDays === 1 ? "" : "s"} overdue` : ""}
                </td>
                <td className={clsx("px-3 py-2 text-right tabular-nums", r.overdueDays !== null && "font-medium text-red-700")}>{r.daysPending ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
