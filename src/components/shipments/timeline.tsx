import clsx from "clsx";
import { StatusBadge } from "@/components/ui";
import { formatDate, formatTime } from "@/lib/format";
import { STATUS_META, TONE_CLASSES } from "@/lib/status";
import type { ShipmentDetail } from "@/server/shipments/queries";

type TimelineEvent = ShipmentDetail["events"][number];

/** Vertical event timeline, newest first, grouped by day. */
export function Timeline({ events, timeZone }: { events: TimelineEvent[]; timeZone: string }) {
  if (!events.length) return <p className="text-sm text-slate-500">No tracking events yet.</p>;

  const groups: { day: string; events: TimelineEvent[] }[] = [];
  for (const e of events) {
    const day = formatDate(e.occurred_at, timeZone);
    const last = groups.at(-1);
    if (last?.day === day) last.events.push(e);
    else groups.push({ day, events: [e] });
  }

  return (
    <ol className="space-y-6">
      {groups.map((g) => (
        <li key={g.day}>
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.day}</p>
          <ol className="relative ml-1.5 border-l border-slate-200">
            {g.events.map((e, i) => {
              const tone = e.status ? TONE_CLASSES[STATUS_META[e.status].tone].dot : "bg-slate-300";
              const isLatest = g === groups[0] && i === 0;
              return (
                <li key={e.id} className="relative pb-5 pl-5 last:pb-0">
                  <span
                    className={clsx(
                      "absolute -left-[5px] top-1.5 size-2.5 rounded-full ring-4 ring-white",
                      tone,
                      isLatest && "ring-brand-100",
                    )}
                    aria-hidden
                  />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <time dateTime={e.occurred_at} className="text-xs font-medium tabular-nums text-slate-500">
                      {formatTime(e.occurred_at, timeZone)}
                    </time>
                    {e.status ? (
                      <StatusBadge status={e.status} />
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600" title="This courier status is not in the mapping file">
                        Unmapped
                      </span>
                    )}
                    {e.source === "MANUAL" ? <span className="text-xs text-slate-400">manual entry</span> : null}
                  </div>
                  <p className="mt-1 text-sm text-slate-900" title={`Courier status: ${e.raw_code ? `${e.raw_code} – ` : ""}${e.raw_status}${e.source ? ` · via ${e.source.toLowerCase()}` : ""}`}>
                    {e.description ?? e.raw_status}
                  </p>
                  <p className="text-xs text-slate-500">
                    {e.location ?? "Location not reported"}
                    <span className="text-slate-400">
                      {" · "}courier status: {e.raw_code ? `${e.raw_code} – ` : ""}
                      {e.raw_status}
                    </span>
                  </p>
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}
