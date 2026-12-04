"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/**
 * Analytics charts. Palette (validated reference palette, light mode): categorical slots in fixed
 * order (blue, orange, aqua, yellow, magenta, green, violet); sequential = one blue ramp. Thin marks, 2px lines, recessive grid,
 * hover tooltips; a legend whenever two series are shown. Text uses ink colours, never series colours.
 */
const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2"];
const INK = "#191919";
const INK_2 = "#666666";
const GRID = "#e7e7e7";
const AXIS = { fontSize: 11, fill: INK_2 };
const BLUE_RAMP = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];

import { fmt, type Formatter } from "@/lib/analytics-format";
export { fmt, type Formatter };

/** Compact axis labels: ₹1.2L-style thousands for money (sign before the ₹). */
const axisLabel = (format: Formatter) => (v: number) => {
  if (format === "pct") return `${v}%`;
  if (format === "int") return Math.round(v).toLocaleString("en-IN");
  if (format === "kg") return `${v} kg`;
  const sign = v < 0 ? "-" : "";
  const a = Math.abs(v);
  return `${sign}₹${a >= 100000 ? `${Math.round(a / 1000)}k` : Math.round(a).toLocaleString("en-IN")}`;
};

function Tip({ active, payload, label, format }: { active?: boolean; payload?: readonly { name?: string; value?: unknown; color?: string }[]; label?: unknown; format: Formatter }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md">
      <p className="font-medium text-slate-900">{String(label ?? "")}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-1.5 text-slate-700">
          <span className="inline-block size-2 rounded-full" style={{ background: p.color }} aria-hidden />
          {p.name}: <span className="tabular-nums text-slate-900">{fmt(typeof p.value === "number" ? p.value : null, format)}</span>
        </p>
      ))}
    </div>
  );
}

/**
 * Monthly trend: one or two series (e.g. this period vs the same months last year). Clicking a
 * point opens that month's shipments (drill-down), when `hrefFor` is given.
 */
export function TrendChart({ data, series, format, ariaLabel }: { data: Record<string, string | number | null>[]; series: { key: string; name: string }[]; format: Formatter; ariaLabel: string }) {
  const router = useRouter();
  if (!data.length) return <Empty />;
  return (
    <div className="h-64" role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={data}
          margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
          onClick={(s) => {
            const i = typeof s?.activeIndex === "number" ? s.activeIndex : s?.activeIndex != null ? Number(s.activeIndex) : -1;
            // Rows may carry an "href": clicking the month opens it (drill-down).
            const href = i >= 0 ? data[i]?.href : null;
            if (typeof href === "string") router.push(href);
          }}
        >
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={12} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={64} tickFormatter={axisLabel(format)} />
          <Tooltip content={(p) => <Tip active={p.active} payload={p.payload as never} label={p.label} format={format} />} cursor={{ stroke: GRID }} />
          {series.length > 1 ? <Legend wrapperStyle={{ fontSize: 12, color: INK_2 }} /> : null}
          {series.map((s, i) => (
            <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={SERIES[i]} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: "#fff" }} activeDot={{ r: 6, style: { cursor: data.some((r) => r.href) ? "pointer" : "default" } }} isAnimationActive={false} connectNulls />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Two or three parts of a whole (e.g. prepaid vs COD), labelled directly and in a legend. */
export function SplitDonut({ parts, format, ariaLabel, max = 3 }: { parts: { name: string; value: number }[]; format: Formatter; ariaLabel: string; max?: number }) {
  // Colour follows the part (its place in `parts`), not its rank: a zero part doesn't repaint the others.
  const shown = parts
    .map((p, i) => ({ ...p, color: SERIES[i % SERIES.length]! }))
    .filter((p) => p.value > 0)
    .slice(0, Math.min(max, SERIES.length));
  const total = shown.reduce((n, p) => n + p.value, 0);
  if (!total) return <Empty />;
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="h-40 w-40" role="img" aria-label={ariaLabel}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={shown} dataKey="value" nameKey="name" innerRadius="60%" outerRadius="100%" stroke="#fff" strokeWidth={2} isAnimationActive={false}>
              {shown.map((p) => (
                <Cell key={p.name} fill={p.color} />
              ))}
            </Pie>
            <Tooltip content={(p) => <Tip active={p.active} payload={p.payload as never} label="" format={format} />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="space-y-1 text-sm">
        {shown.map((p) => (
          <li key={p.name} className="flex items-center gap-2" style={{ color: INK }}>
            <span className="inline-block size-2.5 rounded-sm" style={{ background: p.color }} aria-hidden />
            {p.name}: <strong className="tabular-nums">{fmt(p.value, format)}</strong> <span className="text-slate-500">({Math.round((p.value / total) * 100)}%)</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Ranked list (top products, customers, cities, couriers): one row per item with the name on a
 * single line (shortened with "…", full name on hover), a bar scaled to the largest value and the
 * value. Long names never overlap, at any width. Rows with an href open it (drill-down).
 */
export function RankBars({ data, format, ariaLabel }: { data: { name: string; value: number; href?: string | null; detail?: string | null }[]; format: Formatter; ariaLabel: string }) {
  if (!data.length) return <Empty />;
  const max = Math.max(...data.map((d) => Math.abs(d.value)), 0) || 1;
  return (
    <ol className="space-y-2.5" aria-label={ariaLabel}>
      {data.map((d, i) => {
        const pct = Math.max(1.5, (Math.abs(d.value) / max) * 100);
        const row = (
          <>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate" style={{ color: INK }} title={d.detail ? `${d.name} (${d.detail})` : d.name}>
                <span className="mr-1.5 tabular-nums" style={{ color: INK_2 }}>
                  {i + 1}.
                </span>
                {d.name}
              </span>
              {/* A short identifier (e.g. the SKU) that tells apart names that only differ at the end. */}
              {d.detail ? (
                <span className="max-w-[40%] shrink-0 truncate text-xs" style={{ color: INK_2 }} title={d.detail}>
                  {d.detail}
                </span>
              ) : null}
              <span className="ml-auto shrink-0 font-medium tabular-nums" style={{ color: d.value < 0 ? "#b91c1c" : INK }}>
                {fmt(d.value, format)}
              </span>
            </div>
            <div className="mt-1 h-2 w-full rounded-full" style={{ background: "#f1f5f9" }} aria-hidden>
              <div className="h-2 rounded-full" style={{ width: `${pct}%`, background: d.value < 0 ? "#ec4647" : SERIES[0] }} />
            </div>
          </>
        );
        return (
          <li key={`${d.name}-${i}`}>
            {d.href ? (
              <Link href={d.href} className="-mx-1.5 block rounded-md px-1.5 py-0.5 hover:bg-slate-50">
                {row}
              </Link>
            ) : (
              row
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ------------------------------------------------------------------ India tile map

/** One tile per state / UT, placed roughly where it lies (a tile cartogram, not a geographic map). */
const TILES: [code: string, name: string, col: number, row: number][] = [
  ["JK", "Jammu & Kashmir", 2, 0], ["LA", "Ladakh", 3, 0],
  ["PB", "Punjab", 2, 1], ["HP", "Himachal Pradesh", 3, 1],
  ["HR", "Haryana", 2, 2], ["DL", "Delhi", 3, 2], ["UT", "Uttarakhand", 4, 2],
  ["RJ", "Rajasthan", 1, 3], ["UP", "Uttar Pradesh", 3, 3], ["BR", "Bihar", 5, 3], ["SK", "Sikkim", 6, 3], ["AR", "Arunachal Pradesh", 8, 3],
  ["GJ", "Gujarat", 0, 4], ["MP", "Madhya Pradesh", 2, 4], ["CT", "Chhattisgarh", 4, 4], ["JH", "Jharkhand", 5, 4], ["WB", "West Bengal", 6, 4], ["AS", "Assam", 7, 4], ["NL", "Nagaland", 8, 4],
  ["DN", "Dadra & Nagar Haveli and Daman & Diu", 0, 5], ["MH", "Maharashtra", 2, 5], ["TG", "Telangana", 3, 5], ["OR", "Odisha", 5, 5], ["ML", "Meghalaya", 6, 5], ["TR", "Tripura", 7, 5], ["MN", "Manipur", 8, 5],
  ["GA", "Goa", 1, 6], ["KA", "Karnataka", 2, 6], ["AP", "Andhra Pradesh", 3, 6], ["MZ", "Mizoram", 7, 6],
  ["KL", "Kerala", 2, 7], ["TN", "Tamil Nadu", 3, 7], ["PY", "Puducherry", 4, 7], ["AN", "Andaman & Nicobar", 6, 7],
  ["LD", "Lakshadweep", 1, 7], ["CH", "Chandigarh", 1, 2],
];
const ALIASES: Record<string, string> = {
  "jammu and kashmir": "JK", "j&k": "JK", "orissa": "OR", "uttaranchal": "UT", "pondicherry": "PY", "nct of delhi": "DL", "new delhi": "DL",
  "andaman and nicobar islands": "AN", "andaman & nicobar islands": "AN", "dadra and nagar haveli": "DN", "daman and diu": "DN", "telengana": "TG", "chattisgarh": "CT",
};
/** State name (any common spelling) or 2-letter code → tile code. */
export function stateCode(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = s.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase() === "OD" ? "OR" : t.toUpperCase() === "TS" ? "TG" : t.toUpperCase() === "UK" ? "UT" : t.toUpperCase();
  const low = t.toLowerCase().replace(/\s+/g, " ");
  return ALIASES[low] ?? TILES.find(([, name]) => name.toLowerCase() === low.replace(/ and /g, " & "))?.[0] ?? null;
}

export function IndiaTileMap({ values, format, label }: { values: { state: string; value: number; href?: string }[]; format: Formatter; label: string }) {
  const router = useRouter();
  const [hover, setHover] = useState<string | null>(null);
  const by = new Map<string, { value: number; names: string[]; href?: string }>();
  for (const v of values) {
    const c = stateCode(v.state);
    if (!c) continue;
    const cur = by.get(c) ?? { value: 0, names: [], href: v.href };
    cur.value += v.value;
    cur.names.push(v.state);
    by.set(c, cur);
  }
  const max = Math.max(0, ...[...by.values()].map((v) => v.value));
  const step = (v: number) => (max ? BLUE_RAMP[Math.min(BLUE_RAMP.length - 1, Math.floor((v / max) * (BLUE_RAMP.length - 1)))]! : BLUE_RAMP[0]!);
  const S = 46;
  const unmapped = values.filter((v) => !stateCode(v.state));
  const h = hover ? by.get(hover) : null;
  return (
    <div className="space-y-2">
      <svg viewBox={`0 0 ${9 * S} ${8 * S}`} className="w-full max-w-md" role="img" aria-label={`${label} by state (tile map of India)`}>
        {TILES.map(([code, name, c, r]) => {
          const d = by.get(code);
          const fill = d ? step(d.value) : "#f1f5f9";
          const dark = d && BLUE_RAMP.indexOf(fill) >= 3;
          return (
            <g
              key={code}
              onMouseEnter={() => setHover(code)}
              onMouseLeave={() => setHover(null)}
              onClick={() => d?.href && router.push(d.href)}
              style={{ cursor: d?.href ? "pointer" : "default" }}
            >
              <title>{`${name}: ${d ? fmt(d.value, format) : "no data"}`}</title>
              <rect x={c * S + 2} y={r * S + 2} width={S - 4} height={S - 4} rx={6} fill={fill} stroke={hover === code ? INK : "#fff"} strokeWidth={hover === code ? 2 : 1} />
              <text x={c * S + S / 2} y={r * S + S / 2 + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill={dark ? "#fff" : INK}>
                {code}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="flex items-center gap-2 text-xs text-slate-600">
        <span>Low</span>
        {BLUE_RAMP.map((c) => (
          <span key={c} className="inline-block h-2.5 w-5" style={{ background: c }} aria-hidden />
        ))}
        <span>High ({fmt(max, format)})</span>
      </div>
      <p className="h-4 text-xs text-slate-700" aria-live="polite">{hover ? `${TILES.find((t) => t[0] === hover)?.[1]}: ${h ? fmt(h.value, format) : "no data"}` : "Hover a state; click to see its shipments."}</p>
      {unmapped.length ? <p className="text-xs text-slate-500">Not on the map: {unmapped.map((u) => u.state).join(", ")}</p> : null}
    </div>
  );
}

function Empty() {
  return <p className="py-8 text-center text-sm text-slate-500">No data for these filters.</p>;
}
