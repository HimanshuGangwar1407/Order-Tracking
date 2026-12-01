"use client";

import { useActionState, useState, useTransition } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Card, buttonClasses, inputClasses } from "@/components/ui";
import { addOneAction, importBulkAction, previewBulkAction, type AddState, type PreviewState } from "./actions";

interface CourierOption {
  id: string;
  name: string;
}

const MAX_FILE_BYTES = 2_000_000;

export function AddShipments({ couriers }: { couriers: CourierOption[] }) {
  if (couriers.length === 0) {
    return (
      <Card>
        <p className="text-sm text-slate-600">
          No courier is connected yet. Connect one on the <Link className="text-brand underline" href="/couriers">Couriers</Link> page first.
        </p>
      </Card>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <AddOne couriers={couriers} />
      <BulkAdd couriers={couriers} />
    </div>
  );
}

function Result({ state }: { state: AddState | null }) {
  if (!state) return null;
  return (
    <div role="status" className={clsx("rounded-lg px-3 py-2 text-sm", state.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>
      <p>{state.message}</p>
      {state.summary?.trackingErrors.length ? (
        <ul className="mt-1 list-disc pl-5 text-xs text-slate-700">
          {state.summary.trackingErrors.slice(0, 20).map((e) => (
            <li key={e.awb}>
              <span className="font-mono">{e.awb}</span>: {e.message}
            </li>
          ))}
          <li className="list-none pt-1 text-slate-500">
            New tracking IDs can take a few hours to appear at the courier; the app keeps retrying.
          </li>
        </ul>
      ) : null}
      {state.ok && state.summary?.firstId ? (
        <p className="mt-1">
          <Link className="underline" href={state.summary.added === 1 ? `/shipments/${state.summary.firstId}` : "/shipments"}>
            {state.summary.added === 1 ? "Open the shipment" : "View shipments"}
          </Link>
        </p>
      ) : null}
    </div>
  );
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-slate-700">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-slate-500">{hint}</span> : null}
    </label>
  );
}

function AddOne({ couriers }: { couriers: CourierOption[] }) {
  const [state, action, pending] = useActionState(addOneAction, null);
  return (
    <Card title="Add one shipment">
      <form action={action} className="space-y-3">
        <Field label="Courier">
          <select name="courierId" required className={inputClasses} defaultValue={couriers.length === 1 ? couriers[0]!.id : ""}>
            <option value="" disabled>
              Choose…
            </option>
            {couriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tracking ID (AWB)">
          <input name="awb" required autoComplete="off" className={clsx(inputClasses, "font-mono")} placeholder="e.g. 1234567890123" />
        </Field>
        <Field label="Order no." hint="Optional. The tracking ID is used if you leave it empty.">
          <input name="orderNo" className={inputClasses} />
        </Field>
        <details className="text-sm">
          <summary className="cursor-pointer text-slate-600">Customer details (optional)</summary>
          <div className="mt-3 space-y-3">
            <Field label="Name">
              <input name="name" className={inputClasses} />
            </Field>
            <Field label="Phone">
              <input name="phone" inputMode="tel" className={inputClasses} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="City">
                <input name="city" className={inputClasses} />
              </Field>
              <Field label="Pincode">
                <input name="pincode" inputMode="numeric" className={inputClasses} />
              </Field>
            </div>
          </div>
        </details>
        <button className={buttonClasses.primary} disabled={pending}>
          {pending ? "Adding and fetching tracking…" : "Add shipment"}
        </button>
        <Result state={state} />
      </form>
    </Card>
  );
}

function BulkAdd({ couriers }: { couriers: CourierOption[] }) {
  const [text, setText] = useState("");
  const [defaultCourier, setDefaultCourier] = useState("auto");
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [result, setResult] = useState<AddState | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [previewing, startPreview] = useTransition();
  const [importing, startImport] = useTransition();

  const reset = () => {
    setPreview(null);
    setResult(null);
  };

  const onFile = async (file: File | undefined) => {
    setFileError(null);
    reset();
    if (!file) return;
    if (/\.(xlsx?|ods)$/i.test(file.name)) {
      setFileError("Excel files: open the file, select the rows (with the header row), copy and paste them in the box above, or save it as CSV first.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setFileError("That file is larger than 2 MB: split it into smaller files.");
      return;
    }
    setText(await file.text());
  };

  const valid = preview?.rows?.filter((r) => r.errors.length === 0 && !r.existing).length ?? 0;
  const invalid = preview?.rows?.filter((r) => r.errors.length > 0).length ?? 0;
  const existing = preview?.rows?.filter((r) => r.errors.length === 0 && r.existing).length ?? 0;

  return (
    <Card title="Add many (paste from Excel / Google Sheets, or a CSV file)">
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          Copy the rows <strong>including the header row</strong> from your sheet or from a Delhivery / Ekart export and paste
          them here. Recognised columns: <em>AWB / Waybill / Tracking ID</em> (required), <em>Courier</em>, <em>Order No</em>,{" "}
          <em>Name</em>, <em>Phone</em>, <em>Address</em>, <em>City</em>, <em>State</em>, <em>Pincode</em>. You can also paste just
          a list of tracking IDs, one per line.
        </p>
        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            reset();
          }}
          rows={8}
          spellCheck={false}
          aria-label="Rows to import"
          placeholder={"AWB\tCourier\tOrder No\tName\tCity\n1234567890123\tDelhivery\tORD-1001\tRavi Kumar\tPune"}
          className={clsx(inputClasses, "font-mono text-xs")}
        />
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Or choose a CSV file">
            <input type="file" accept=".csv,.tsv,.txt,text/csv,.xlsx,.xls" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" />
          </Field>
          <Field label="Courier for rows without a Courier column" hint="Detect: from the AWB format and by asking the connected couriers.">
            <select value={defaultCourier} onChange={(e) => (setDefaultCourier(e.target.value), reset())} className={inputClasses}>
              <option value="auto">Detect automatically</option>
              <option value="">None (use the Courier column)</option>
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <button
            type="button"
            className={buttonClasses.secondary}
            disabled={!text.trim() || previewing}
            onClick={() =>
              startPreview(async () => {
                setResult(null);
                setPreview(await previewBulkAction(text, defaultCourier || null));
              })
            }
          >
            {previewing ? "Checking…" : "Check rows"}
          </button>
        </div>
        {fileError ? <p className="text-sm text-red-700">{fileError}</p> : null}

        {preview && !preview.ok ? <p className="text-sm text-red-700">{preview.message}</p> : null}
        {preview?.problems?.map((p) => (
          <p key={p} className="text-sm text-amber-700">
            {p}
          </p>
        ))}

        {preview?.rows?.length ? (
          <>
            <p className="text-sm text-slate-700">
              <strong>{valid}</strong> ready to add · {existing} already in the app · <span className={invalid ? "text-red-700" : ""}>{invalid} with errors</span>
              {preview.columns && Object.keys(preview.columns).length ? (
                <span className="text-slate-500"> · columns used: {Object.values(preview.columns).join(", ")}</span>
              ) : null}
            </p>
            <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-1.5">Line</th>
                    <th className="px-2 py-1.5">Tracking ID</th>
                    <th className="px-2 py-1.5">Courier</th>
                    <th className="px-2 py-1.5">Order</th>
                    <th className="px-2 py-1.5">Customer</th>
                    <th className="px-2 py-1.5">Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.rows.map((r) => (
                    <tr key={r.line} className={r.errors.length ? "bg-red-50" : r.existing ? "bg-slate-50 text-slate-500" : ""}>
                      <td className="px-2 py-1.5 text-slate-500">{r.line}</td>
                      <td className="px-2 py-1.5 font-mono">{r.awb || "—"}</td>
                      <td className="px-2 py-1.5">{r.courierName ?? "—"}</td>
                      <td className="px-2 py-1.5">{r.orderNo}</td>
                      <td className="px-2 py-1.5">{[r.name, r.city, r.pincode].filter(Boolean).join(", ") || "—"}</td>
                      <td className="px-2 py-1.5">
                        {r.errors.length ? <span className="text-red-700">{r.errors.join("; ")}</span> : r.existing ? "already added" : <span className="text-green-700">OK</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              className={buttonClasses.primary}
              disabled={valid === 0 || importing}
              onClick={() =>
                startImport(async () => {
                  const r = await importBulkAction(text, defaultCourier || null);
                  setResult(r);
                  if (r.ok) setPreview(null);
                })
              }
            >
              {importing ? "Adding and fetching tracking…" : `Add ${valid} shipment${valid === 1 ? "" : "s"}`}
            </button>
          </>
        ) : null}
        <Result state={result} />
      </div>
    </Card>
  );
}
