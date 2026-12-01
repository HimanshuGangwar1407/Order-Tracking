"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { buttonClasses, inputClasses } from "@/components/ui";
import { manifestAction, schedulePickupAction } from "./actions";

/** Pickup scheduling, manifest and label sizes for a booked shipment (shipment detail page). */
export function BookingActions({ id, canBook, pickupStatus, manifestRef, cancelled }: { id: string; canBook: boolean; pickupStatus: string | null; manifestRef: string | null; cancelled: boolean }) {
  const [when, setWhen] = useState(() => ({ date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + 86_400_000)), time: "14:00", closeTime: "18:00" }));
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string; url?: string | null } | null>(null);
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-2">
        <a href={`/api/shipments/${id}/label?size=4x6`} target="_blank" rel="noreferrer" className={clsx(buttonClasses.secondary, "py-1.5")}>
          Label 4×6
        </a>
        <a href={`/api/shipments/${id}/label?size=a4`} target="_blank" rel="noreferrer" className={clsx(buttonClasses.secondary, "py-1.5")}>
          Label A4
        </a>
        {canBook && !cancelled ? (
          <>
            <button type="button" disabled={pending} onClick={() => setOpen((o) => !o)} className={clsx(buttonClasses.secondary, "py-1.5")}>
              {pickupStatus ? "Reschedule pickup" : "Schedule pickup"}
            </button>
            {!manifestRef ? (
              <button type="button" disabled={pending} onClick={() => start(async () => setResult(await manifestAction([id])))} className={clsx(buttonClasses.secondary, "py-1.5")}>
                Generate manifest
              </button>
            ) : null}
          </>
        ) : null}
      </div>
      {open ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await schedulePickupAction([id], when);
              setResult(r);
              if (r.ok) setOpen(false);
            });
          }}
        >
          <label className="text-xs text-slate-500">
            Date
            <input type="date" value={when.date} onChange={(e) => setWhen({ ...when, date: e.target.value })} className={inputClasses} />
          </label>
          <label className="text-xs text-slate-500">
            Time
            <input type="time" value={when.time} onChange={(e) => setWhen({ ...when, time: e.target.value })} className={inputClasses} />
          </label>
          <label className="text-xs text-slate-500">
            Closes at
            <input type="time" value={when.closeTime} onChange={(e) => setWhen({ ...when, closeTime: e.target.value })} className={inputClasses} />
          </label>
          <button type="submit" disabled={pending} className={buttonClasses.primary}>
            {pending ? "Scheduling…" : "Schedule"}
          </button>
        </form>
      ) : null}
      {result ? (
        <p className={clsx("rounded-lg px-3 py-2", result.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>
          {result.message}
          {result.url ? (
            <>
              {" "}
              <a href={result.url} target="_blank" rel="noreferrer" className="underline">
                Download manifest
              </a>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
