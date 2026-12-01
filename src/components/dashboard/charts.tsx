"use client";

import { useRouter } from "next/navigation";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/**
 * Dashboard charts. Each chart is a single series (its title names it, so no legend), thin
 * rounded bars, a recessive grid and a hover tooltip. Status bars use the app's status colours
 * and are always labelled with the status name, so colour is never the only cue.
 */
const BRAND = "var(--brand, #7c3aed)";
const AXIS = { fontSize: 11, fill: "#64748b" };
const STATUS_HEX: Record<string, string> = {
  green: "#10b981",
  blue: "#3b82f6",
  amber: "#f59e0b",
  red: "#ef4444",
  grey: "#94a3b8",
};

interface TipProps {
  active?: boolean;
  payload?: readonly { value?: unknown; payload?: { name?: string } }[];
  label?: unknown;
  unit?: string;
}

function TooltipBox({ active, payload, label, unit }: TipProps) {
  if (!active || !payload?.length) return null;
  const v = payload[0]!.value;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md">
      <p className="font-medium text-slate-900">
        {String(label ?? payload[0]!.payload?.name ?? "")}
      </p>
      <p className="text-slate-600">
        {typeof v === "number" ? v.toLocaleString("en-IN") : String(v)}
        {unit ?? ""}
      </p>
    </div>
  );
}

export function PerDayChart({
  data,
}: {
  data: { day: string; label: string; total: number }[];
}) {
  if (!data.length) return <Empty />;
  return (
    <div className="h-56" role="img" aria-label="Shipments created per day">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          margin={{ top: 8, right: 8, bottom: 0, left: -16 }}
          barCategoryGap={2}
        >
          <CartesianGrid vertical={false} stroke="#f1f5f9" />
          <XAxis
            dataKey="label"
            tick={AXIS}
            tickLine={false}
            axisLine={{ stroke: "#e2e8f0" }}
            interval="preserveStartEnd"
            minTickGap={16}
          />
          <YAxis
            allowDecimals={false}
            tick={AXIS}
            tickLine={false}
            axisLine={false}
            width={40}
          />
          <Tooltip
            cursor={{ fill: "#f8fafc" }}
            content={(p) => (
              <TooltipBox
                active={p.active}
                payload={p.payload as TipProps["payload"]}
                label={p.label}
                unit=" shipments"
              />
            )}
          />
          <Bar
            dataKey="total"
            fill={BRAND}
            radius={[4, 4, 0, 0]}
            maxBarSize={28}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Horizontal bars with the category name on the axis (status, courier…). Bars with an `href`
 * open it on click (e.g. the shipments list filtered to that status and period); the same links
 * are listed below the chart for keyboard and screen-reader users.
 */
export function CategoryBars({
  data,
  unit,
  max,
  ariaLabel,
}: {
  data: { name: string; value: number; tone?: string; href?: string }[];
  unit?: string;
  max?: number;
  ariaLabel: string;
}) {
  const router = useRouter();
  if (!data.length) return <Empty />;
  const linked = data.some((d) => d.href);
  const open = (i: number | undefined) => {
    const href = i === undefined ? undefined : data[i]?.href;
    if (href) router.push(href);
  };
  return (
    <div>
      <div
        style={{ height: Math.max(120, data.length * 30 + 20) }}
        role="img"
        aria-label={ariaLabel}
        className={
          linked ? "[&_.recharts-bar-rectangle]:cursor-pointer" : undefined
        }
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            layout="vertical"
            margin={{ top: 0, right: 40, bottom: 0, left: 0 }}
            barCategoryGap={6}
            onClick={(state) =>
              open(
                typeof state?.activeIndex === "number"
                  ? state.activeIndex
                  : state?.activeIndex != null
                    ? Number(state.activeIndex)
                    : undefined,
              )
            }
          >
            <CartesianGrid horizontal={false} stroke="#f1f5f9" />
            <XAxis
              type="number"
              domain={[0, max ?? "auto"]}
              tick={AXIS}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
            />
            <YAxis
              type="category"
              dataKey="name"
              tick={{ ...AXIS, fill: "#334155" }}
              tickLine={false}
              axisLine={false}
              width={130}
            />
            <Tooltip
              cursor={{ fill: "#f8fafc" }}
              content={(p) => (
                <TooltipBox
                  active={p.active}
                  payload={p.payload as TipProps["payload"]}
                  label={p.label}
                  unit={unit}
                />
              )}
            />
            <Bar
              dataKey="value"
              radius={[0, 4, 4, 0]}
              maxBarSize={18}
              isAnimationActive={false}
              label={{
                position: "right",
                fontSize: 11,
                fill: "#334155",
                formatter: (v: unknown) =>
                  `${Number(v).toLocaleString("en-IN")}${unit ?? ""}`,
              }}
            >
              {data.map((d) => (
                <Cell
                  key={d.name}
                  fill={d.tone ? (STATUS_HEX[d.tone] ?? BRAND) : BRAND}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {linked ? (
        <ul className="sr-only">
          {data.map((d) =>
            d.href ? (
              <li key={d.name}>
                <a href={d.href}>
                  {d.name}: {d.value}
                  {unit ?? ""}
                </a>
              </li>
            ) : null,
          )}
        </ul>
      ) : null}
    </div>
  );
}

function Empty() {
  return (
    <p className="py-8 text-center text-sm text-slate-500">
      No data in this period.
    </p>
  );
}
