"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { inputClasses } from "@/components/ui";
import { fmt, type Formatter } from "@/lib/analytics-format";

type Value = string | number | null;
export interface OrderTableColumn {
  key: string;
  label: string;
  format: Formatter | "text";
}

const PAGE = 50;

/** Order-level charges: search, sort by any column, 50 rows a page. */
export function OrdersTable({ rows, columns }: { rows: Record<string, Value>[]; columns: OrderTableColumn[] }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: "date", desc: true });
  const [page, setPage] = useState(0);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const hit = needle ? rows.filter((r) => ["order", "awb", "customer", "state", "pin", "courier", "status", "payment"].some((k) => String(r[k] ?? "").toLowerCase().includes(needle))) : rows;
    const dir = sort.desc ? -1 : 1;
    return [...hit].sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      if (x === y) return 0;
      if (x === null || x === undefined) return 1; // empty values last, either way
      if (y === null || y === undefined) return -1;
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
            placeholder="Order no., AWB, customer, state, PIN…"
            className={inputClasses}
          />
        </label>
        <p className="text-xs text-slate-500">
          {shown.length.toLocaleString("en-IN")} order{shown.length === 1 ? "" : "s"}
        </p>
      </div>
      {slice.length ? (
        <div className="max-h-[32rem] overflow-auto">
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
              {slice.map((r) => (
                <tr key={String(r.key)}>
                  {columns.map((c, j) => {
                    const v = r[c.key];
                    const text = c.format === "text" ? (v ?? "—") : fmt(typeof v === "number" ? v : null, c.format);
                    return (
                      <td key={c.key} className={clsx("whitespace-nowrap py-1.5 pr-4", c.format !== "text" && "text-right tabular-nums", typeof v === "number" && v < 0 && "text-red-700")}>
                        {j === 0 ? (
                          <Link href={`/shipments/${String(r.key)}`} className="text-brand-700 hover:underline">
                            {String(text)}
                          </Link>
                        ) : (
                          String(text)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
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
