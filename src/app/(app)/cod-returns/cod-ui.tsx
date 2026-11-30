"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ResultMessage, type ActionResult } from "@/components/forms";
import { buttonClasses, inputClasses } from "@/components/ui";
import { bulkCodAction, updateReturnAction } from "./actions";

interface CodRow {
  id: string;
  shipmentId: string;
  awb: string;
  customer: string;
  courier: string;
  amount: string;
  status: string;
  delivered: string;
  collectedAge: number | null;
  ref: string | null;
}

export function CodTable({ rows, canEdit }: { rows: CodRow[]; canEdit: boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [ref, setRef] = useState("");
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const all = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const act = (status: "COLLECTED" | "REMITTED" | "DISPUTED") =>
    start(async () => {
      const r = await bulkCodAction([...selected], status, ref);
      setResult(r);
      if (r.ok) setSelected(new Set());
    });

  return (
    <div className="space-y-2">
      {canEdit && selected.size ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-100 bg-brand-50/60 p-2 text-sm">
          <strong className="px-1">{selected.size} selected</strong>
          <button type="button" disabled={pending} className={clsx(buttonClasses.secondary, "py-1.5")} onClick={() => act("COLLECTED")}>
            Mark collected
          </button>
          <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="UTR / remittance ref." className={clsx(inputClasses, "w-48 py-1.5")} />
          <button type="button" disabled={pending} className={clsx(buttonClasses.primary, "py-1.5")} onClick={() => act("REMITTED")}>
            Mark remitted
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
              <th className="px-3 py-2">AWB</th>
              <th className="px-3 py-2">Customer</th>
              <th className="px-3 py-2">Courier</th>
              <th className="px-3 py-2 text-right">Amount</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Delivered</th>
              <th className="px-3 py-2">Awaiting</th>
              <th className="px-3 py-2">UTR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className={selected.has(r.id) ? "bg-brand-50/40" : ""}>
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
                  <Link href={`/shipments/${r.shipmentId}`} className="text-brand-700 hover:underline">
                    {r.awb}
                  </Link>
                </td>
                <td className="px-3 py-2">{r.customer}</td>
                <td className="px-3 py-2">{r.courier}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.amount}</td>
                <td className="px-3 py-2">{r.status}</td>
                <td className="px-3 py-2 text-xs">{r.delivered}</td>
                <td className={clsx("px-3 py-2 text-xs", (r.collectedAge ?? 0) > 7 && "font-medium text-red-700")}>{r.collectedAge === null ? "—" : `${r.collectedAge} days`}</td>
                <td className="px-3 py-2 text-xs">{r.ref ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ReturnRow({
  row,
  canEdit,
}: {
  row: { id: string; shipmentId: string; awb: string; courier: string; city: string; value: string; reason: string; details: string | null; status: string; condition: string; initiated: string; received: string | null };
  canEdit: boolean;
}) {
  const [status, setStatus] = useState(row.status);
  const [condition, setCondition] = useState(row.condition);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const dirty = status !== row.status || condition !== row.condition;
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <Link href={`/shipments/${row.shipmentId}`} className="font-medium text-brand-700 hover:underline">
          {row.awb}
        </Link>
        <span className="text-sm text-slate-600">
          {" "}
          · {row.courier} · {row.city} · {row.value}
        </span>
        <p className="text-sm text-slate-700">
          {row.reason}
          {row.details ? <span className="text-slate-500">: {row.details}</span> : null}
        </p>
        <p className="text-xs text-slate-500">
          Initiated {row.initiated}
          {row.received ? ` · received ${row.received}` : ""}
        </p>
        {result && !result.ok ? <ResultMessage result={result} /> : null}
      </div>
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={clsx(inputClasses, "w-auto py-1.5")} aria-label="Return status">
            <option value="INITIATED">Initiated</option>
            <option value="IN_TRANSIT">Returning</option>
            <option value="RECEIVED">Received</option>
            <option value="CLOSED">Closed</option>
          </select>
          <select value={condition} onChange={(e) => setCondition(e.target.value)} className={clsx(inputClasses, "w-auto py-1.5")} aria-label="Condition">
            <option value="">Condition…</option>
            <option value="GOOD">Good</option>
            <option value="DAMAGED">Damaged</option>
            <option value="PARTIAL">Partial</option>
            <option value="MISSING">Missing items</option>
          </select>
          <button type="button" disabled={!dirty || pending} className={clsx(buttonClasses.secondary, "py-1.5")} onClick={() => start(async () => setResult(await updateReturnAction(row.id, status, condition)))}>
            {pending ? "Saving…" : "Save"}
          </button>
        </div>
      ) : (
        <span className="text-sm text-slate-600">{row.status.toLowerCase().replace("_", " ")}</span>
      )}
    </li>
  );
}
