"use client";

import { Fragment, useMemo, useState } from "react";
import clsx from "clsx";
import { inputClasses } from "@/components/ui";
import { fmt, type Formatter } from "@/lib/analytics-format";

type Value = string | number | null;
export interface OrderTableColumn {
  key: string;
  label: string;
  format: Formatter | "text";
}
export interface AddressDetail {
  status: string;
  label: string;
  problems: string[];
  fields: { field: string; shopify: string | null; courier: string | null; result: string }[];
}

const PAGE = 50;
/** Address badge colours: green verified / OK, amber minor, red mismatch / issues, grey missing. */
const BADGE: Record<string, string> = {
  VERIFIED: "bg-green-50 text-green-800 ring-green-200",
  OK: "bg-green-50 text-green-800 ring-green-200",
  MINOR: "bg-amber-50 text-amber-900 ring-amber-200",
  MISMATCH: "bg-red-50 text-red-800 ring-red-200",
  ISSUES: "bg-red-50 text-red-800 ring-red-200",
  MISSING: "bg-slate-100 text-slate-700 ring-slate-200",
};
const FIELD_RESULT: Record<string, string> = { match: "text-green-700", minor: "text-amber-700", mismatch: "text-red-700 font-medium", missing: "text-slate-500" };

/** Orders with every charge: search, sort by any column, 50 a page; the address badge opens Shopify vs courier. */
export function OrdersTable({ rows, columns, addresses }: { rows: Record<string, Value>[]; columns: OrderTableColumn[]; addresses: Record<string, AddressDetail> }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: "date", desc: true });
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const hit = needle ? rows.filter((r) => ["order", "awbs", "customer", "state", "couriers", "status", "payment", "channel", "address"].some((k) => String(r[k] ?? "").toLowerCase().includes(needle))) : rows;
    const dir = sort.desc ? -1 : 1;
    return [...hit].sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      if (x === y) return 0;
      if (x === null || x === undefined || x === "") return 1;
      if (y === null || y === undefined || y === "") return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * dir;
    });
  }, [rows, q, sort]);

  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages - 1);
  const slice = shown.slice(current * PAGE, current * PAGE + PAGE);
  const sortBy = (key: string) => {
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: true }));
    setPage(0);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="w-full text-xs text-slate-500 sm:w-72">
          Search orders
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            placeholder="Order no., AWB, customer, state…"
            className={inputClasses}
          />
        </label>
        <p className="text-xs text-slate-500">
          {shown.length.toLocaleString("en-IN")} order{shown.length === 1 ? "" : "s"}
        </p>
      </div>
      {slice.length ? (
        <div className="max-h-[36rem] overflow-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="sticky top-0 z-10 bg-white text-xs text-slate-500">
              <tr>
                {columns.map((c) => {
                  const active = sort.key === c.key;
                  return (
                    <th key={c.key} scope="col" aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"} className={clsx("whitespace-nowrap py-2 pr-4 font-medium", c.format !== "text" && "text-right")}>
                      <button type="button" onClick={() => sortBy(c.key)} className={clsx("inline-flex items-center gap-1 hover:text-slate-900", active && "text-slate-900")}>
                        {c.label}
                        <span aria-hidden className="text-[10px]">
                          {active ? (sort.desc ? "▼" : "▲") : ""}
                        </span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {slice.map((r) => {
                const key = String(r.key);
                const addr = addresses[key];
                return (
                  <Fragment key={key}>
                    <tr>
                      {columns.map((c) => {
                        const v = r[c.key];
                        if (c.key === "address") {
                          return (
                            <td key={c.key} className="whitespace-nowrap py-1.5 pr-4">
                              {addr && addr.status !== "NONE" ? (
                                <button type="button" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key} className={clsx("rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", BADGE[addr.status])}>
                                  {addr.label}
                                </button>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          );
                        }
                        if (c.key === "basis") {
                          return (
                            <td key={c.key} className={clsx("whitespace-nowrap py-1.5 pr-4", v === "Estimated" ? "font-medium text-orange-700" : v === "Courier billed" ? "text-green-700" : "text-slate-600")}>
                              {String(v ?? "—")}
                            </td>
                          );
                        }
                        const text = c.format === "text" ? (v || "—") : fmt(typeof v === "number" ? v : null, c.format);
                        return (
                          <td key={c.key} className={clsx("whitespace-nowrap py-1.5 pr-4", c.format !== "text" && "text-right tabular-nums", typeof v === "number" && v < 0 && "text-red-700", c.key === "match" && v && "font-medium text-amber-700")}>
                            {String(text)}
                          </td>
                        );
                      })}
                    </tr>
                    {open === key && addr ? (
                      <tr className="bg-slate-50">
                        <td colSpan={columns.length} className="px-3 py-3">
                          <AddressCompare detail={addr} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-slate-500">No orders match.</p>
      )}
      {pages > 1 ? (
        <nav aria-label="Order pages" className="flex items-center justify-end gap-2 text-sm">
          <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40">
            Previous
          </button>
          <span className="text-xs text-slate-600">
            Page {current + 1} of {pages}
          </span>
          <button type="button" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40">
            Next
          </button>
        </nav>
      ) : null}
    </div>
  );
}

function AddressCompare({ detail }: { detail: AddressDetail }) {
  if (!detail.fields.length)
    return (
      <div className="text-sm">
        <p className="font-medium text-slate-900">{detail.label}</p>
        <ul className="mt-1 list-disc pl-5 text-slate-700">
          {detail.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="overflow-x-auto">
      <table className="text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="py-1 pr-4 font-medium" />
            <th className="py-1 pr-4 font-medium">Shopify (shipping address)</th>
            <th className="py-1 pr-4 font-medium">Courier (consignee)</th>
            <th className="py-1 font-medium">Result</th>
          </tr>
        </thead>
        <tbody>
          {detail.fields.map((f) => (
            <tr key={f.field}>
              <td className="py-1 pr-4 text-xs text-slate-500">{f.field}</td>
              <td className="py-1 pr-4">{f.shopify ?? "—"}</td>
              <td className="py-1 pr-4">{f.courier ?? "—"}</td>
              <td className={clsx("py-1 text-xs", FIELD_RESULT[f.result])}>{f.result === "match" ? "Same" : f.result === "minor" ? "Spelt differently" : f.result === "mismatch" ? "Different" : "Missing"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
