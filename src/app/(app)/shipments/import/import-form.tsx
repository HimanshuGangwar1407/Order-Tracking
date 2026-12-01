"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Download } from "lucide-react";
import { Card, buttonClasses } from "@/components/ui";
import { importShipmentsAction, previewImportAction, type ImportPreview, type ImportResult } from "./actions";

export function ImportForm({ canBookWith }: { canBookWith: string[] }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [book, setBook] = useState(false);
  const [checking, startCheck] = useTransition();
  const [importing, startImport] = useTransition();

  const formData = () => {
    const fd = new FormData();
    const file = fileRef.current?.files?.[0];
    if (file) fd.set("file", file);
    if (book) fd.set("book", "1");
    return fd;
  };
  const rows = preview?.shipments ?? [];
  const valid = rows.filter((r) => r.valid).length;
  const withErrors = rows.filter((r) => r.errors.length).length;
  const existing = rows.filter((r) => r.existing).length;

  const downloadErrors = () => {
    const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const lines = ["Lines,Order No,Courier,AWB,Errors", ...rows.filter((r) => r.errors.length).map((r) => [r.lines.join(" "), r.orderNo, r.courierName, r.awb ?? "", r.errors.join("; ")].map(esc).join(","))];
    const blob = new Blob([`﻿${lines.join("\r\n")}`], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "import-errors.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <Card title="Upload">
      <div className="space-y-4">
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={() => {
            setPreview(null);
            setResult(null);
          }}
          className="block text-sm"
          aria-label="Spreadsheet file"
        />
        {canBookWith.length ? (
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={book} onChange={(e) => setBook(e.target.checked)} className="mt-0.5 size-4 accent-brand" />
            <span>
              Book rows without an AWB with the courier ({canBookWith.join(", ")}). Other rows without an AWB are saved as drafts.
            </span>
          </label>
        ) : null}
        <button type="button" disabled={checking} className={buttonClasses.secondary} onClick={() => startCheck(async () => setPreview(await previewImportAction(formData())))}>
          {checking ? "Checking…" : "Check file"}
        </button>

        {preview && !preview.ok ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{preview.message}</p> : null}
        {preview?.problems?.map((p) => (
          <p key={p} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {p}
          </p>
        ))}

        {rows.length ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>
                <strong>{valid}</strong> shipment{valid === 1 ? "" : "s"} ready · {existing} already in the app ·{" "}
                <span className={withErrors ? "text-red-700" : ""}>{withErrors} with errors</span>
              </span>
              {withErrors ? (
                <button type="button" onClick={downloadErrors} className="inline-flex items-center gap-1 text-brand hover:underline">
                  <Download className="size-4" aria-hidden /> Download error report
                </button>
              ) : null}
            </div>
            <div className="max-h-[28rem] overflow-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-1.5">Lines</th>
                    <th className="px-2 py-1.5">Order</th>
                    <th className="px-2 py-1.5">Courier</th>
                    <th className="px-2 py-1.5">AWB</th>
                    <th className="px-2 py-1.5">Customer</th>
                    <th className="px-2 py-1.5">Products</th>
                    <th className="px-2 py-1.5">Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.lines.join("-")} className={clsx(r.errors.length ? "bg-red-50" : r.existing ? "bg-slate-50 text-slate-500" : "")}>
                      <td className="px-2 py-1.5 text-slate-500">{r.lines.join(", ")}</td>
                      <td className="px-2 py-1.5">{r.orderNo}</td>
                      <td className="px-2 py-1.5">{r.courierName}</td>
                      <td className="px-2 py-1.5 font-mono">{r.awb ?? <span className="text-slate-400">{book ? "book" : "draft"}</span>}</td>
                      <td className="px-2 py-1.5">{[r.customer, r.city].filter(Boolean).join(", ")}</td>
                      <td className="px-2 py-1.5">{r.products}</td>
                      <td className="px-2 py-1.5">{r.errors.length ? <span className="text-red-700">{r.errors.join("; ")}</span> : r.existing ? "already added" : <span className="text-green-700">OK</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              disabled={valid === 0 || importing}
              className={buttonClasses.primary}
              onClick={() =>
                startImport(async () => {
                  const r = await importShipmentsAction(formData());
                  setResult(r);
                  if (r.ok) setPreview(null);
                })
              }
            >
              {importing ? "Importing…" : `Import ${valid} shipment${valid === 1 ? "" : "s"}`}
            </button>
          </div>
        ) : null}

        {result ? (
          <div className={clsx("rounded-lg px-3 py-2 text-sm", result.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>
            <p>{result.message}</p>
            {result.failed?.length ? (
              <ul className="mt-1 list-disc pl-5 text-xs">
                {result.failed.slice(0, 20).map((f, i) => (
                  <li key={i}>
                    {f.orderNo}: {f.message}
                  </li>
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
