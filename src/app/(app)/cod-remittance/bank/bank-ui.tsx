"use client";

import { useRef, useState, useTransition } from "react";
import clsx from "clsx";
import { ResultMessage, type ActionResult } from "@/components/forms";
import { Card, buttonClasses, inputClasses } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { applyBankAction, previewBankAction, type BankPreview } from "../actions";

const inr = (n: number) => formatMoney(n, "INR");

export function BankUpload({ fields }: { fields: { key: string; label: string }[] }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<BankPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [result, setResult] = useState<ActionResult | null>(null);
  const [checking, startCheck] = useTransition();
  const [saving, startSave] = useTransition();

  const form = (withMapping: boolean) => {
    const fd = new FormData();
    const f = fileRef.current?.files?.[0];
    if (f) fd.set("file", f);
    if (withMapping) fd.set("mapping", JSON.stringify(mapping));
    return fd;
  };
  const check = (withMapping: boolean) =>
    startCheck(async () => {
      setResult(null);
      const p = await previewBankAction(form(withMapping));
      setPreview(p);
      if (p.ok && p.mapping) setMapping(p.mapping as Record<string, string | null>);
    });

  return (
    <Card title="Bank statement">
      <div className="space-y-4">
        <input
          ref={fileRef}
          type="file"
          aria-label="Bank statement file"
          accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={() => {
            setPreview(null);
            setResult(null);
            check(false);
          }}
          className="block text-sm"
        />
        {checking ? <p className="text-sm text-slate-500">Reading the statement…</p> : null}
        {preview && !preview.ok ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{preview.message}</p> : null}
        {preview?.ok ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              {preview.credits} credit line{preview.credits === 1 ? "" : "s"} · <strong>{preview.matches?.length ?? 0}</strong> remittance{preview.matches?.length === 1 ? "" : "s"} found by UTR · {preview.unmatched} remittance{preview.unmatched === 1 ? "" : "s"} with a UTR not in this statement.
            </p>
            <details className="rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-medium text-slate-900">Column mapping</summary>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {fields.map((f) => (
                  <label key={f.key} className="text-xs text-slate-600">
                    {f.label}
                    <select value={mapping[f.key] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value || null }))} className={clsx(inputClasses, "mt-0.5 py-1.5")}>
                      <option value="">Not in this file</option>
                      {preview.headers?.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <button type="button" disabled={checking} className={clsx(buttonClasses.secondary, "mt-3 py-1.5")} onClick={() => check(true)}>
                Re-check with this mapping
              </button>
            </details>
            {preview.matches?.length ? (
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-4">Remittance</th>
                    <th className="py-1.5 pr-4">UTR</th>
                    <th className="py-1.5 pr-4">Credited on</th>
                    <th className="py-1.5 pr-4 text-right">Credited</th>
                    <th className="py-1.5 text-right">Remittance net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.matches.map((m) => (
                    <tr key={m.utr} className={clsx(m.differs && "text-red-700")}>
                      <td className="py-1.5 pr-4">{m.ref}</td>
                      <td className="py-1.5 pr-4">{m.utr}</td>
                      <td className="py-1.5 pr-4">{m.date ?? "—"}</td>
                      <td className="py-1.5 pr-4 text-right tabular-nums">{inr(m.amount)}</td>
                      <td className="py-1.5 text-right tabular-nums">{inr(m.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <button
              type="button"
              disabled={saving || !preview.matches?.length}
              className={buttonClasses.primary}
              onClick={() =>
                startSave(async () => {
                  const r = await applyBankAction(form(true));
                  setResult(r);
                  if (r.ok) setPreview(null);
                })
              }
            >
              {saving ? "Saving…" : `Record ${preview.matches?.length ?? 0} bank receipt${preview.matches?.length === 1 ? "" : "s"}`}
            </button>
          </div>
        ) : null}
        <ResultMessage result={result} />
      </div>
    </Card>
  );
}
