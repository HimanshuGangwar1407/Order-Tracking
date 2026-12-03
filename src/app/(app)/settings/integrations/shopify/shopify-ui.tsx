"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { buttonClasses, inputClasses } from "@/components/ui";
import { initialImportAction, registerWebhooksAction, syncNowAction, testConnectionAction, type ShopifyActionResult } from "./actions";

export function ShopifyControls({ configured, importDone, importDays }: { configured: boolean; importDone: boolean; importDays: number | null }) {
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<ShopifyActionResult | null>(null);
  const [days, setDays] = useState(String(importDays ?? 30));
  const run = (label: string, fn: () => Promise<ShopifyActionResult>) =>
    start(async () => {
      setBusy(label);
      setResult(null);
      try {
        setResult(await fn());
      } catch (e) {
        setResult({ ok: false, message: e instanceof Error ? e.message : "Something went wrong." });
      } finally {
        setBusy(null);
      }
    });
  const disabled = pending || !configured;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={disabled} onClick={() => run("test", testConnectionAction)} className={buttonClasses.secondary}>
          {busy === "test" ? "Testing…" : "Test connection"}
        </button>
        <button type="button" disabled={disabled || !importDone} title={importDone ? undefined : "Run the first import first"} onClick={() => run("sync", syncNowAction)} className={buttonClasses.primary}>
          {busy === "sync" ? "Syncing…" : "Sync now"}
        </button>
        <button type="button" disabled={disabled} onClick={() => run("hooks", registerWebhooksAction)} className={buttonClasses.secondary}>
          {busy === "hooks" ? "Registering…" : "Register webhooks"}
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-slate-700">{importDone ? "Import again from" : "First import: orders from the last"}</span>
          <select value={days} onChange={(e) => setDays(e.target.value)} className={inputClasses} aria-label="Import period">
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days (needs read_all_orders beyond 60 days)</option>
          </select>
        </label>
        <button type="button" disabled={disabled} onClick={() => run("import", () => initialImportAction(Number(days)))} className={importDone ? buttonClasses.secondary : buttonClasses.primary}>
          {busy === "import" ? "Importing…" : importDone ? "Re-import" : "Start first import"}
        </button>
        <p className="w-full text-xs text-slate-500">Large stores continue importing in the background every 15 minutes. Importing again never creates duplicates.</p>
      </div>
      {result ? <p className={clsx("rounded-lg px-3 py-2 text-sm", result.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>{result.message}</p> : null}
    </div>
  );
}
