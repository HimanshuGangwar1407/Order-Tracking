"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import clsx from "clsx";
import { buttonClasses, inputClasses } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { chooseQuote, type QuoteRow } from "@/server/shipping/rank";
import { bookAction, getRatesAction, parseBulkAction } from "../actions";

interface Row {
  rows: number[];
  parcel: Record<string, unknown>;
  error: string | null;
  quote?: QuoteRow | null;
  quoteError?: string;
  booked?: { shipmentId: string; awb: string | null } | null;
  bookError?: string;
}

const inr = (n: number) => formatMoney(n, "INR");
const receiver = (p: Record<string, unknown>) => p.receiver as { name: string; city: string; postal_code: string };

export function BulkBooking({ addresses, couriers, testMode, template }: { addresses: { id: string; name: string; is_default: boolean }[]; couriers: { id: string; name: string }[]; testMode: boolean; template: string }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pickup, setPickup] = useState(addresses.find((a) => a.is_default)?.id ?? addresses[0]?.id ?? "");
  const [rule, setRule] = useState<"cheapest" | "fastest" | "preferred">("cheapest");
  const [preferred, setPreferred] = useState(couriers[0]?.id ?? "");
  const [rows, setRows] = useState<Row[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, start] = useTransition();
  const [progress, setProgress] = useState<string | null>(null);

  const valid = rows.filter((r) => !r.error);
  const quoted = valid.filter((r) => r.quote);
  const toBook = quoted.filter((r) => !r.booked);
  const booked = rows.filter((r) => r.booked);
  const total = toBook.reduce((s, r) => s + (r.quote?.amount ?? 0), 0);

  const read = () =>
    start(async () => {
      setMessage(null);
      const f = fileRef.current?.files?.[0];
      if (!f) return;
      const fd = new FormData();
      fd.set("file", f);
      fd.set("pickup_address_id", pickup);
      const res = await parseBulkAction(fd);
      if (!res.ok) return setMessage(res.message ?? "Reading the file failed.");
      setRows(res.parcels ?? []);
    });

  const quoteAll = () =>
    start(async () => {
      const next = [...rows];
      for (let i = 0; i < next.length; i++) {
        const r = next[i]!;
        if (r.error || r.booked) continue;
        setProgress(`Getting rates ${i + 1} of ${next.length}…`);
        const p = r.parcel;
        const res = await getRatesAction({ pickup_address_id: pickup, dest_pin: receiver(p).postal_code, dead_kg: p.dead_kg, length_cm: p.length_cm, width_cm: p.width_cm, height_cm: p.height_cm, boxes: p.boxes, payment_type: p.payment_type, cod_amount: p.cod_amount, declared_value: p.declared_value });
        next[i] = res.ok && res.result ? { ...r, quote: chooseQuote(res.result.rows, rule, preferred), quoteError: res.result.rows.length ? undefined : "No courier serves this parcel" } : { ...r, quote: null, quoteError: res.message ?? "Rates failed" };
        setRows([...next]);
      }
      setProgress(null);
    });

  const bookAll = () =>
    start(async () => {
      setConfirm(false);
      const next = [...rows];
      for (let i = 0; i < next.length; i++) {
        const r = next[i]!;
        if (!r.quote || r.booked || r.error) continue;
        setProgress(`Booking ${i + 1} of ${next.length}…`);
        const res = await bookAction({ ...r.parcel, pickup_address_id: pickup }, r.quote);
        next[i] = res.ok ? { ...r, booked: { shipmentId: res.shipmentId!, awb: res.awb ?? null }, bookError: undefined } : { ...r, bookError: res.message };
        setRows([...next]);
      }
      setProgress(null);
    });

  const ids = booked.map((r) => r.booked!.shipmentId).join(",");
  return (
    <div className="space-y-5">
      {testMode ? <div className="rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">TEST MODE: nothing is booked for real.</div> : null}
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-slate-700">Pickup address</span>
          <select value={pickup} onChange={(e) => setPickup(e.target.value)} className={inputClasses} aria-label="Pickup address">
            {addresses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium text-slate-700">Choose courier by</span>
          <select value={rule} onChange={(e) => setRule(e.target.value as typeof rule)} className={inputClasses} aria-label="Choose courier by">
            <option value="cheapest">Cheapest</option>
            <option value="fastest">Fastest</option>
            <option value="preferred">Preferred courier</option>
          </select>
        </label>
        {rule === "preferred" ? (
          <label className="text-sm">
            <span className="mb-1 block font-medium text-slate-700">Preferred courier</span>
            <select value={preferred} onChange={(e) => setPreferred(e.target.value)} className={inputClasses} aria-label="Preferred courier">
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <span className="mt-0.5 block text-xs text-slate-500">Cheapest overall when it can&apos;t take a parcel</span>
          </label>
        ) : null}
        <div className="text-sm">
          <span className="mb-1 block font-medium text-slate-700">File (CSV or Excel)</span>
          <input ref={fileRef} type="file" aria-label="Bulk booking file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={read} className="block text-sm" />
          <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`} download="bulk-booking-template.csv" className="text-xs text-brand underline">
            Download the template
          </a>
        </div>
      </div>
      {message ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p> : null}

      {rows.length ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-700">
              {rows.length} parcel{rows.length === 1 ? "" : "s"} · {rows.length - valid.length} with errors · {quoted.length} quoted · {booked.length} booked
            </span>
            <button type="button" disabled={busy || !valid.length} onClick={quoteAll} className={buttonClasses.secondary}>
              Get rates for all
            </button>
            <button type="button" disabled={busy || !toBook.length} onClick={() => setConfirm(true)} className={buttonClasses.primary}>
              Book {toBook.length} parcel{toBook.length === 1 ? "" : "s"} ({inr(total)})
            </button>
            {booked.length ? (
              <>
                <a href={`/api/labels?ids=${ids}&size=4x6`} target="_blank" rel="noreferrer" className={buttonClasses.secondary}>
                  All labels 4×6
                </a>
                <a href={`/api/labels?ids=${ids}&size=a4`} target="_blank" rel="noreferrer" className={buttonClasses.secondary}>
                  All labels A4
                </a>
              </>
            ) : null}
            {progress ? <span className="text-slate-500">{progress}</span> : null}
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2">Rows</th>
                  <th className="px-3 py-2">Order / receiver</th>
                  <th className="px-3 py-2">Parcel</th>
                  <th className="px-3 py-2">Chosen courier</th>
                  <th className="px-3 py-2 text-right">Price</th>
                  <th className="px-3 py-2">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, i) => (
                  <tr key={i} className={clsx(r.error && "bg-red-50/60")}>
                    <td className="px-3 py-2 text-xs text-slate-500">{r.rows.join(", ")}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{String(r.parcel.order_no || "—")}</div>
                      <div className="text-xs text-slate-500">
                        {receiver(r.parcel).name}, {receiver(r.parcel).city} {receiver(r.parcel).postal_code}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {String(r.parcel.dead_kg ?? "?")} kg · {String(r.parcel.payment_type)}
                      {r.parcel.payment_type === "COD" ? ` ${inr(Number(r.parcel.cod_amount) || 0)}` : ""}
                    </td>
                    <td className="px-3 py-2 text-xs">{r.quote ? `${r.quote.courierName}${r.quote.service !== r.quote.courierName ? ` · ${r.quote.service}` : ""}${r.quote.maxDays !== null ? ` · ${r.quote.maxDays} days` : ""}${r.quote.source === "rate_card" ? " (estimate)" : ""}` : (r.quoteError ?? "—")}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.quote ? inr(r.quote.amount) : "—"}</td>
                    <td className="px-3 py-2 text-xs">
                      {r.error ? (
                        <span className="text-red-700">{r.error}</span>
                      ) : r.booked ? (
                        <Link href={`/shipments/${r.booked.shipmentId}`} className="font-medium text-green-700 hover:underline">
                          Booked · {r.booked.awb}
                        </Link>
                      ) : r.bookError ? (
                        <span className="text-red-700">{r.bookError}</span>
                      ) : (
                        <span className="text-slate-500">ready</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {confirm ? (
        <div role="alertdialog" aria-modal="true" aria-labelledby="bulk-confirm" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl">
            <h2 id="bulk-confirm" className="text-lg font-semibold">
              Book {toBook.length} {testMode ? "TEST " : ""}parcel{toBook.length === 1 ? "" : "s"}?
            </h2>
            <p className={clsx("rounded-lg px-3 py-2 text-sm font-medium", testMode ? "bg-amber-50 text-amber-900" : "bg-red-50 text-red-800")}>
              {testMode ? "TEST MODE: no real bookings, nothing is charged." : `Real bookings: about ${inr(total)} in total will be charged by the couriers.`}
            </p>
            <ul className="max-h-40 space-y-0.5 overflow-auto text-sm">
              {Object.entries(toBook.reduce<Record<string, { n: number; amount: number }>>((acc, r) => {
                const k = r.quote!.courierName;
                acc[k] = { n: (acc[k]?.n ?? 0) + 1, amount: (acc[k]?.amount ?? 0) + r.quote!.amount };
                return acc;
              }, {})).map(([name, v]) => (
                <li key={name}>
                  {name}: {v.n} parcel{v.n === 1 ? "" : "s"}, {inr(v.amount)}
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirm(false)} className={buttonClasses.secondary}>
                Cancel
              </button>
              <button type="button" onClick={bookAll} className={buttonClasses.primary}>
                {testMode ? "Book test parcels" : "Book all"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
