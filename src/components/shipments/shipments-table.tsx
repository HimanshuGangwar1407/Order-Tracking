"use client";

import { useMemo, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { ArrowDown, ArrowUp, Columns3, Download, RefreshCw, XCircle } from "lucide-react";
import { StatusBadge, buttonClasses, inputClasses } from "@/components/ui";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import type { NormalizedStatus } from "@/lib/couriers/types";
import { carrierLabel } from "@/lib/couriers/carrier";
import { bulkCancelAction, bulkRefreshAction, type BulkResult } from "@/app/(app)/shipments/actions";

export interface TableRow {
  id: string;
  order_no: string;
  invoice_no: string | null;
  awb: string | null;
  ship_to_name: string | null;
  ship_to_phone: string | null;
  ship_to_city: string | null;
  ship_to_state: string | null;
  ship_to_country: string;
  payment_type: string;
  cod_amount: number | null;
  declared_value: number | null;
  currency: string;
  current_status: string;
  current_status_at: string;
  last_location: string | null;
  created_at: string;
  shipment_date: string;
  dispatched_at: string | null;
  edd: string | null;
  delivered_at: string | null;
  is_delayed: boolean;
  is_demo: boolean;
  attempt_count: number;
  courier: { id: string; name: string } | null;
  /** Who carries it when booked through an aggregator ("Delhivery Surface (2kg)"). */
  carrier_name?: string | null;
}

type ColKey = "customer" | "courier" | "status" | "destination" | "payment" | "value" | "created" | "dispatched" | "edd" | "updated" | "location" | "attempts";

const COLUMNS: { key: ColKey; label: string; sort?: string; defaultOn: boolean }[] = [
  { key: "customer", label: "Customer", defaultOn: true },
  { key: "courier", label: "Courier", defaultOn: true },
  { key: "status", label: "Status", defaultOn: true },
  { key: "destination", label: "Destination", sort: "city", defaultOn: true },
  { key: "payment", label: "Payment", defaultOn: true },
  { key: "value", label: "Value", sort: "value", defaultOn: false },
  { key: "created", label: "Date", sort: "created", defaultOn: true },
  { key: "dispatched", label: "Dispatched", sort: "dispatched", defaultOn: false },
  { key: "edd", label: "EDD", sort: "edd", defaultOn: true },
  { key: "updated", label: "Last update", sort: "updated", defaultOn: false },
  { key: "location", label: "Last location", defaultOn: false },
  { key: "attempts", label: "Attempts", defaultOn: false },
];
const STORAGE_KEY = "shipments.columns.v1";

const DEFAULT_COLS = COLUMNS.filter((c) => c.defaultOn).map((c) => c.key);
const listeners = new Set<() => void>();

function readSaved(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // private mode etc.: defaults
  }
}

/** Chosen columns, remembered per browser (localStorage), without a hydration mismatch. */
function useColumns() {
  const saved = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    readSaved,
    () => null,
  );
  const cols = useMemo<ColKey[]>(() => {
    try {
      const parsed = JSON.parse(saved ?? "null");
      return Array.isArray(parsed) ? parsed.filter((k: string) => COLUMNS.some((c) => c.key === k)) : DEFAULT_COLS;
    } catch {
      return DEFAULT_COLS;
    }
  }, [saved]);
  const toggle = (k: ColKey) => {
    const next = cols.includes(k) ? cols.filter((x) => x !== k) : COLUMNS.map((c) => c.key).filter((x) => x === k || cols.includes(x));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    listeners.forEach((l) => l());
  };
  return { cols, toggle };
}

export function ShipmentsTable({
  rows,
  timeZone,
  canRefresh = false,
  canWrite = false,
  selectable = true,
}: {
  rows: TableRow[];
  timeZone: string;
  canRefresh?: boolean;
  canWrite?: boolean;
  selectable?: boolean;
}) {
  const { cols, toggle } = useColumns();
  const [picker, setPicker] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const pathname = usePathname();
  const params = useSearchParams();
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const showSelect = selectable && (canRefresh || canWrite || true);

  const sortHref = (key: string) => {
    const p = new URLSearchParams(params.toString());
    const current = p.get("sort") ?? "created";
    const dir = p.get("dir") ?? "desc";
    p.set("sort", key);
    p.set("dir", current === key && dir === "desc" ? "asc" : "desc");
    p.delete("page");
    return `${pathname}?${p}`;
  };
  const sortIcon = (key: string) => {
    if ((params.get("sort") ?? "created") !== key) return null;
    return params.get("dir") === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />;
  };
  const visible = useMemo(() => COLUMNS.filter((c) => cols.includes(c.key)), [cols]);

  const cell = (s: TableRow, key: ColKey) => {
    switch (key) {
      case "customer":
        return (
          <>
            <div className="text-slate-900">{s.ship_to_name ?? "—"}</div>
            {s.ship_to_phone ? <div className="text-xs text-slate-500">{s.ship_to_phone}</div> : null}
          </>
        );
      case "courier":
        return carrierLabel(s.carrier_name, s.courier?.name);
      case "status":
        return (
          <div className="flex flex-col items-start gap-1">
            <StatusBadge status={s.current_status as NormalizedStatus} />
            {s.is_delayed && s.current_status !== "DELAYED" ? <StatusBadge status="DELAYED" /> : null}
          </div>
        );
      case "destination":
        return [s.ship_to_city, s.ship_to_state, s.ship_to_country].filter(Boolean).join(", ") || "—";
      case "payment":
        return s.payment_type === "COD" ? (
          <span>
            COD <span className="text-xs text-slate-500">{formatMoney(s.cod_amount, s.currency)}</span>
          </span>
        ) : (
          "Prepaid"
        );
      case "value":
        return formatMoney(s.declared_value, s.currency);
      case "created":
        return formatDate(s.shipment_date, timeZone);
      case "dispatched":
        return formatDate(s.dispatched_at, timeZone);
      case "edd":
        return formatDate(s.edd, "UTC");
      case "updated":
        return formatDateTime(s.current_status_at, timeZone);
      case "location":
        return <span className="text-xs">{s.last_location ?? "—"}</span>;
      case "attempts":
        return s.attempt_count;
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {selected.size > 0 ? (
          <BulkBar ids={[...selected]} canRefresh={canRefresh} canWrite={canWrite} onDone={() => setSelected(new Set())} />
        ) : (
          <span className="text-xs text-slate-500">{selectable ? "Select rows for bulk actions." : ""}</span>
        )}
        <div className="relative">
          <button type="button" className={clsx(buttonClasses.secondary, "py-1.5")} onClick={() => setPicker((v) => !v)} aria-expanded={picker}>
            <Columns3 className="size-4" aria-hidden /> Columns
          </button>
          {picker ? (
            <div className="absolute right-0 z-20 mt-1 w-52 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
              {COLUMNS.map((c) => (
                <label key={c.key} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={cols.includes(c.key)} onChange={() => toggle(c.key)} className="size-4 accent-brand" />
                  {c.label}
                </label>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {/* Desktop table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                {showSelect ? (
                  <th className="w-8 px-3 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all on this page"
                      checked={allSelected}
                      onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))}
                      className="size-4 accent-brand"
                    />
                  </th>
                ) : null}
                <th className="px-4 py-3">
                  <Link href={sortHref("awb")} className="inline-flex items-center gap-1 hover:text-slate-800">
                    AWB / Order {sortIcon("awb")}
                  </Link>
                </th>
                {visible.map((c) => (
                  <th key={c.key} className="whitespace-nowrap px-4 py-3">
                    {c.sort ? (
                      <Link href={sortHref(c.sort)} className="inline-flex items-center gap-1 hover:text-slate-800">
                        {c.label} {sortIcon(c.sort)}
                      </Link>
                    ) : (
                      c.label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((s) => (
                <tr key={s.id} className={clsx("hover:bg-slate-50", selected.has(s.id) && "bg-brand-50/50")}>
                  {showSelect ? (
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${s.awb ?? s.order_no}`}
                        checked={selected.has(s.id)}
                        onChange={() =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (next.has(s.id)) next.delete(s.id);
                            else next.add(s.id);
                            return next;
                          })
                        }
                        className="size-4 accent-brand"
                      />
                    </td>
                  ) : null}
                  <td className="px-4 py-3">
                    <Link href={`/shipments/${s.id}`} className="font-medium text-brand-700 hover:underline">
                      {s.awb ?? "No AWB yet"}
                    </Link>
                    <div className="flex items-center gap-1.5 text-xs text-slate-500">
                      {s.order_no}
                      {s.is_demo ? <span className="rounded bg-slate-100 px-1 text-[10px] uppercase tracking-wide text-slate-500">Demo</span> : null}
                    </div>
                  </td>
                  {visible.map((c) => (
                    <td key={c.key} className="px-4 py-3 text-slate-700">
                      {cell(s, c.key)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile cards */}
        <ul className="divide-y divide-slate-100 md:hidden">
          {rows.map((s) => (
            <li key={s.id} className="flex items-start gap-3 px-4 py-3">
              {showSelect ? (
                <input
                  type="checkbox"
                  aria-label={`Select ${s.awb ?? s.order_no}`}
                  checked={selected.has(s.id)}
                  onChange={() =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (next.has(s.id)) next.delete(s.id);
                      else next.add(s.id);
                      return next;
                    })
                  }
                  className="mt-1 size-4 accent-brand"
                />
              ) : null}
              <Link href={`/shipments/${s.id}`} className="block min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-900">{s.awb ?? "No AWB yet"}</p>
                    <p className="truncate text-xs text-slate-500">
                      {s.order_no}
                      {s.ship_to_name ? ` · ${s.ship_to_name}` : ""}
                    </p>
                  </div>
                  <StatusBadge status={s.current_status as NormalizedStatus} />
                </div>
                <p className="mt-1 truncate text-xs text-slate-500">
                  {carrierLabel(s.carrier_name, s.courier?.name)} · {[s.ship_to_city, s.ship_to_country].filter(Boolean).join(", ")} · EDD {formatDate(s.edd, "UTC")}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function BulkBar({ ids, canRefresh, canWrite, onDone }: { ids: string[]; canRefresh: boolean; canWrite: boolean; onDone: () => void }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<BulkResult | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  const [reason, setReason] = useState("");
  const exportHref = (format: string) => `/api/exports/shipments?format=${format}&ids=${ids.join(",")}`;

  return (
    <div className="w-full space-y-2 rounded-lg border border-brand-100 bg-brand-50/60 p-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <strong className="px-1">{ids.length} selected</strong>
        {canRefresh ? (
          <button type="button" disabled={pending} className={clsx(buttonClasses.secondary, "py-1.5")} onClick={() => start(async () => setResult(await bulkRefreshAction(ids)))}>
            <RefreshCw className={clsx("size-4", pending && "animate-spin")} aria-hidden /> Refresh tracking
          </button>
        ) : null}
        {["xlsx", "csv", "pdf"].map((f) => (
          <a key={f} href={exportHref(f)} className={clsx(buttonClasses.secondary, "py-1.5")}>
            <Download className="size-4" aria-hidden /> {f === "xlsx" ? "Excel" : f.toUpperCase()}
          </a>
        ))}
        {canWrite ? (
          <button type="button" disabled={pending} className={clsx(buttonClasses.secondary, "py-1.5 text-red-700")} onClick={() => setCancelOpen((v) => !v)}>
            <XCircle className="size-4" aria-hidden /> Cancel…
          </button>
        ) : null}
        <button type="button" className="ml-auto text-xs text-slate-500 hover:text-slate-800" onClick={onDone}>
          Clear selection
        </button>
      </div>
      {cancelOpen ? (
        <div className="space-y-2 rounded-lg bg-white p-3 text-sm">
          <p className="text-slate-700">
            Cancel {ids.length} shipment{ids.length === 1 ? "" : "s"}? Shipments booked with a courier that supports cancellation are cancelled with the courier. Delivered, returned or lost
            shipments are skipped.
          </p>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" className={inputClasses} maxLength={300} />
          <label className="flex items-center gap-2 text-slate-700">
            <input type="checkbox" checked={localOnly} onChange={(e) => setLocalOnly(e.target.checked)} className="size-4 accent-brand" />
            Also mark as cancelled in the app when the courier&apos;s API can&apos;t cancel (cancel it in the courier&apos;s panel yourself)
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending}
              className="inline-flex items-center rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
              onClick={() =>
                start(async () => {
                  setResult(await bulkCancelAction(ids, localOnly, reason));
                  setCancelOpen(false);
                })
              }
            >
              {pending ? "Cancelling…" : "Confirm cancel"}
            </button>
            <button type="button" className={clsx(buttonClasses.secondary, "py-1.5")} onClick={() => setCancelOpen(false)}>
              Keep shipments
            </button>
          </div>
        </div>
      ) : null}
      {result ? (
        <div className={clsx("rounded-lg px-3 py-2 text-sm", result.ok ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-900")}>
          <p>{result.message}</p>
          {[...(result.details?.failed ?? []), ...(result.details?.skipped ?? [])].length ? (
            <ul className="mt-1 list-disc pl-5 text-xs">
              {[...(result.details?.failed ?? []), ...(result.details?.skipped ?? [])].slice(0, 10).map((f) => (
                <li key={f.id}>
                  <span className="font-mono">{f.awb ?? "—"}</span>: {f.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
