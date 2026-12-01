"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ResultMessage, type ActionResult } from "@/components/forms";
import { buttonClasses, inputClasses } from "@/components/ui";
import { updateReturnAction } from "./actions";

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
