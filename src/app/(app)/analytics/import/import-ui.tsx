"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import clsx from "clsx";
import { buttonClasses, inputClasses } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { importChargesAction, importSalesAction, previewChargesAction, type ChargesPreview } from "./actions";

export function ChargesUpload({ couriers, fields }: { couriers: { id: string; name: string }[]; fields: { key: string; label: string }[] }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [courier, setCourier] = useState(couriers[0]?.id ?? "");
  const [preview, setPreview] = useState<ChargesPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const fd = (withMapping: boolean) => {
    const f = new FormData();
    const file = fileRef.current?.files?.[0];
    if (file) f.set("file", file);
    if (withMapping) f.set("mapping", JSON.stringify(mapping));
    return f;
  };
  const check = (withMapping: boolean) =>
    start(async () => {
      setResult(null);
      if (!fileRef.current?.files?.[0]) return;
      const p = await previewChargesAction(courier, fd(withMapping));
      setPreview(p);
      if (p.ok && p.mapping) setMapping(p.mapping as Record<string, string | null>);
    });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-slate-700">Courier (whose report this is)</span>
          <select value={courier} onChange={(e) => (setCourier(e.target.value), setPreview(null))} aria-label="Courier" className={clsx(inputClasses, "w-56")}>
            {couriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <input ref={fileRef} type="file" aria-label="Charges report file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={() => check(false)} className="block text-sm" />
      </div>
      {preview && !preview.ok ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{preview.message}</p> : null}
      {preview?.ok ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            <strong>{preview.awbs}</strong> AWBs, {formatMoney(preview.total ?? 0, "INR")} in charges.
          </p>
          {preview.problems?.map((p) => (
            <p key={p} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {p}
            </p>
          ))}
          <details className="rounded-lg border border-slate-200 p-3">
            <summary className="cursor-pointer text-sm font-medium">Column mapping (saved for this courier)</summary>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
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
            <button type="button" className={clsx(buttonClasses.secondary, "mt-3 py-1.5")} disabled={pending} onClick={() => check(true)}>
              Re-check with this mapping
            </button>
          </details>
          <button type="button" disabled={pending || !preview.awbs} onClick={() => start(async () => setResult(await importChargesAction(courier, fd(true))))} className={buttonClasses.primary}>
            {pending ? "Importing…" : "Import actual charges"}
          </button>
        </div>
      ) : null}
      {result ? <p className={clsx("rounded-lg px-3 py-2 text-sm", result.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>{result.message}</p> : null}
    </div>
  );
}

export function SalesUpload({ defaultGst }: { defaultGst: number }) {
  const [result, action, pending] = useActionState(importSalesAction, null);
  return (
    <form action={action} className="space-y-3">
      <input type="file" name="file" aria-label="Sales file" required accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="block text-sm" />
      <div className="flex flex-wrap items-end gap-4 text-sm">
        <label className="flex items-center gap-2">
          <select name="values_include_gst" defaultValue="on" className={clsx(inputClasses, "w-auto py-1")} aria-label="Do the values include GST?">
            <option value="on">Values include GST</option>
            <option value="off">Values exclude GST</option>
          </select>
        </label>
        <label className="text-xs text-slate-500">
          GST rate (%)
          <input name="gst_percent" type="number" min={0} max={100} step="0.01" placeholder={String(defaultGst)} className={clsx(inputClasses, "w-24 py-1")} />
        </label>
        <button disabled={pending} className={buttonClasses.primary}>
          {pending ? "Importing…" : "Import sales"}
        </button>
      </div>
      {result ? <p className={clsx("rounded-lg px-3 py-2 text-sm", result.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>{result.message}</p> : null}
    </form>
  );
}
