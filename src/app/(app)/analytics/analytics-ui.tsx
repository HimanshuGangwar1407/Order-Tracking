"use client";

import { useState, useTransition } from "react";
import { ResultMessage, type ActionResult } from "@/components/forms";
import { buttonClasses } from "@/components/ui";
import { estimateCostsAction, refreshAnalyticsAction } from "./actions";

export function RefreshAnalyticsButton() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" disabled={pending} onClick={() => start(async () => setResult(await refreshAnalyticsAction()))} className={buttonClasses.secondary}>
        {pending ? "Refreshing…" : "Refresh now"}
      </button>
      {result ? <div className="text-xs"><ResultMessage result={result} /></div> : null}
    </div>
  );
}

export function EstimateCostsButton() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <div className="space-y-1">
      <button type="button" disabled={pending} onClick={() => start(async () => setResult(await estimateCostsAction()))} className={buttonClasses.secondary}>
        {pending ? "Estimating (up to 40 s)…" : "Estimate missing shipping costs"}
      </button>
      {result ? <div className="max-w-md text-xs"><ResultMessage result={result} /></div> : null}
    </div>
  );
}
