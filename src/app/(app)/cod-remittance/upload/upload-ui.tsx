"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Card, buttonClasses, inputClasses } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { importRemittanceAction, previewRemittanceAction, type RemittancePreview } from "../actions";

type Mapping = Record<string, string | boolean | null>;
const inr = (n: number) => formatMoney(n, "INR");

export function RemittanceUpload({ couriers, initialCourier, fields, saved }: { couriers: { id: string; name: string }[]; initialCourier: string; fields: { key: string; label: string }[]; saved: Record<string, boolean> }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [courier, setCourier] = useState(initialCourier);
  const [preview, setPreview] = useState<RemittancePreview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [result, setResult] = useState<{ ok: boolean; message: string; details?: string[] } | null>(null);
  const [checking, startCheck] = useTransition();
  const [importing, startImport] = useTransition();

  const form = (withMapping: boolean, m: Mapping = mapping) => {
    const fd = new FormData();
    const f = fileRef.current?.files?.[0];
    if (f) fd.set("file", f);
    if (withMapping) fd.set("mapping", JSON.stringify(m));
    return fd;
  };
  const check = (withMapping: boolean, m?: Mapping) =>
    startCheck(async () => {
      setResult(null);
      if (!fileRef.current?.files?.[0]) return;
      const p = await previewRemittanceAction(courier, form(withMapping, m));
      setPreview(p);
      if (p.ok && p.mapping) setMapping(p.mapping as Mapping);
    });
  const run = () =>
    startImport(async () => {
      const r = await importRemittanceAction(courier, form(true));
      setResult(r);
      if (r.ok) setPreview(null);
    });

  return (
    <Card title="Upload">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block font-medium text-slate-700">Courier (who paid this remittance)</span>
            <select
              value={courier}
              onChange={(e) => {
                setCourier(e.target.value);
                setPreview(null);
                setResult(null);
              }}
              className={clsx(inputClasses, "w-64")}
              aria-label="Courier"
            >
              <option value="">Choose…</option>
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {saved[c.id] ? " (mapping saved)" : ""}
                </option>
              ))}
            </select>
          </label>
          <input
            ref={fileRef}
            type="file"
            aria-label="Remittance report file"
            disabled={!courier}
            accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={() => {
              setPreview(null);
              setResult(null);
              check(false);
            }}
            className="block text-sm disabled:opacity-50"
          />
        </div>
        {checking ? <p className="text-sm text-slate-500">Reading the file…</p> : null}
        {preview && !preview.ok ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{preview.message}</p> : null}

        {preview?.ok ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              <strong>{preview.remittances?.length ?? 0}</strong> remittance{preview.remittances?.length === 1 ? "" : "s"} with <strong>{preview.totals?.shipments ?? 0}</strong> shipment line{preview.totals?.shipments === 1 ? "" : "s"} in {preview.rows} row{preview.rows === 1 ? "" : "s"}
              {preview.usedSaved ? " · using the saved column mapping" : ""}. Totals: gross {inr(preview.totals?.gross ?? 0)}, deductions {inr(preview.totals?.deductions ?? 0)}, net {inr(preview.totals?.net ?? 0)}.
            </p>
            {[...(preview.problems ?? []), ...(preview.warnings ?? [])].map((p) => (
              <p key={p} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {p}
              </p>
            ))}
            <details open={!preview.usedSaved} className="rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-medium text-slate-900">Column mapping (saved for this courier)</summary>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {fields.map((f) => (
                  <label key={f.key} className="text-xs text-slate-600">
                    {f.label}
                    <select
                      value={(mapping[f.key] as string | null) ?? ""}
                      onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value || null }))}
                      className={clsx(inputClasses, "mt-0.5 py-1.5", (f.key === "remittance_ref" || f.key === "utr") && !mapping.remittance_ref && !mapping.utr && "ring-red-400")}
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
              <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={Boolean(mapping.totals_repeated)} onChange={(e) => setMapping((m) => ({ ...m, totals_repeated: e.target.checked }))} className="mt-0.5 size-4 accent-brand" />
                <span>
                  Gross, deduction and net columns hold the <strong>remittance&apos;s totals</strong>, repeated on every shipment row (take them once). Leave unticked when they are per shipment (they are added up).
                </span>
              </label>
              <button type="button" disabled={checking} className={clsx(buttonClasses.secondary, "mt-3 py-1.5")} onClick={() => check(true)}>
                Re-check with this mapping
              </button>
            </details>
            {preview.remittances?.length ? (
              <div className="max-h-72 overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2 py-1.5">Remittance</th>
                      <th className="px-2 py-1.5">UTR</th>
                      <th className="px-2 py-1.5">Date</th>
                      <th className="px-2 py-1.5">Status</th>
                      <th className="px-2 py-1.5 text-right">Gross</th>
                      <th className="px-2 py-1.5 text-right">Deductions</th>
                      <th className="px-2 py-1.5 text-right">Net</th>
                      <th className="px-2 py-1.5 text-right">Shipments</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.remittances.map((r) => (
                      <tr key={r.ref}>
                        <td className="px-2 py-1">{r.ref}</td>
                        <td className="px-2 py-1">{r.utr ?? "—"}</td>
                        <td className="px-2 py-1">{r.date ?? "—"}</td>
                        <td className="px-2 py-1">{r.status}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{inr(r.gross)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{inr(r.deductions)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{inr(r.net)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{r.shipments}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <button type="button" disabled={importing || !preview.remittances?.length} className={buttonClasses.primary} onClick={run}>
              {importing ? "Importing…" : `Import ${preview.remittances?.length ?? 0} remittance${preview.remittances?.length === 1 ? "" : "s"}`}
            </button>
          </div>
        ) : null}

        {result ? (
          <div className={clsx("rounded-lg px-3 py-2 text-sm", result.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>
            <p>{result.message}</p>
            {result.details?.length ? (
              <ul className="mt-1 list-disc pl-5 text-xs">
                {result.details.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            ) : null}
            {result.ok ? (
              <Link href="/cod-remittance?tab=remittances" className="mt-1 inline-block underline">
                View remittances
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
