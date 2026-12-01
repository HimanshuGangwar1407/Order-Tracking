"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Card, buttonClasses, inputClasses } from "@/components/ui";
import { importReportAction, previewReportAction, type ReportImportResult, type ReportPreview } from "./actions";

type Mapping = Record<string, string | null>;

export function ReportUpload({ courierId, fields, hasSaved }: { courierId: string; fields: { key: string; label: string; required: boolean }[]; hasSaved: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [result, setResult] = useState<ReportImportResult | null>(null);
  const [checking, startCheck] = useTransition();
  const [importing, startImport] = useTransition();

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
      const p = await previewReportAction(courierId, form(withMapping));
      setPreview(p);
      if (p.ok && p.mapping) setMapping(p.mapping as Mapping);
    });
  const run = () =>
    startImport(async () => {
      const r = await importReportAction(courierId, form(true));
      setResult(r);
      if (r.ok) setPreview(null);
    });

  return (
    <Card title="Upload">
      <div className="space-y-4">
        <input
          ref={fileRef}
          type="file"
          aria-label="Courier report file"
          accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={() => {
            setPreview(null);
            setResult(null);
            check(false);
          }}
          className="block text-sm"
        />
        {checking ? <p className="text-sm text-slate-500">Reading the file…</p> : null}
        {preview && !preview.ok ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{preview.message}</p> : null}

        {preview?.ok ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              <strong>{preview.shipments}</strong> shipment{preview.shipments === 1 ? "" : "s"} in {preview.rows} row{preview.rows === 1 ? "" : "s"}
              {preview.withoutAwb ? ` · ${preview.withoutAwb} row${preview.withoutAwb === 1 ? "" : "s"} without an AWB skipped` : ""}
              {preview.usedSaved ? " · using the saved column mapping" : ""}
            </p>
            {preview.problems?.map((p) => (
              <p key={p} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {p}
              </p>
            ))}
            <details open={!preview.usedSaved || !hasSaved} className="rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-medium text-slate-900">Column mapping</summary>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {fields.map((f) => (
                  <label key={f.key} className="text-xs text-slate-600">
                    {f.label}
                    {f.required ? " *" : ""}
                    <select
                      value={mapping[f.key] ?? ""}
                      onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value || null }))}
                      className={clsx(inputClasses, "mt-0.5 py-1.5", f.required && !mapping[f.key] && "ring-red-400")}
                    >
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
            {preview.sample?.length ? (
              <div className="max-h-60 overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-slate-600">
                    <tr>
                      {preview.headers?.map((h) => (
                        <th key={h} className="whitespace-nowrap px-2 py-1.5">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.sample.map((r, i) => (
                      <tr key={i}>
                        {r.map((c, j) => (
                          <td key={j} className="whitespace-nowrap px-2 py-1">
                            {c}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <button type="button" disabled={importing || !mapping.awb || !preview.shipments} className={buttonClasses.primary} onClick={run}>
              {importing ? "Importing and fetching tracking…" : `Import ${preview.shipments} shipment${preview.shipments === 1 ? "" : "s"}`}
            </button>
          </div>
        ) : null}

        {result ? (
          <div className={clsx("rounded-lg px-3 py-2 text-sm", result.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>
            <p>{result.message}</p>
            {result.errors?.length ? (
              <ul className="mt-1 list-disc pl-5 text-xs">
                {result.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            ) : null}
            {result.ok ? (
              <Link href="/shipments" className="mt-1 inline-block underline">
                View shipments
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
