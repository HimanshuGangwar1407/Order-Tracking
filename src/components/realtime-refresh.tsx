"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { supabaseBrowser } from "@/lib/supabase/browser";

/**
 * Live updates through Supabase Realtime: when shipments, tracking events or exceptions change
 * (RLS applies to what this user receives), re-render the page's server data. Changes arriving
 * close together are batched into one refresh.
 */
export function RealtimeRefresh({ tables = ["shipments", "tracking_events", "exceptions"], minIntervalMs = 3000 }: { tables?: string[]; minIntervalMs?: number }) {
  const router = useRouter();
  const [status, setStatus] = useState<"connecting" | "live" | "offline">("connecting");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tablesKey = tables.join(",");

  useEffect(() => {
    const supabase = supabaseBrowser();
    const channel = supabase.channel(`live:${tablesKey}`);
    for (const table of tablesKey.split(",")) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, () => {
        if (timer.current) return;
        timer.current = setTimeout(() => {
          timer.current = null;
          setUpdatedAt(new Date());
          router.refresh();
        }, minIntervalMs);
      });
    }
    channel.subscribe((s) => setStatus(s === "SUBSCRIBED" ? "live" : s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED" ? "offline" : "connecting"));
    return () => {
      if (timer.current) clearTimeout(timer.current);
      supabase.removeChannel(channel);
    };
  }, [router, tablesKey, minIntervalMs]);

  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500" title={updatedAt ? `Last live update ${updatedAt.toLocaleTimeString()}` : "Updates appear automatically"}>
      <span className={clsx("size-2 rounded-full", status === "live" ? "animate-pulse bg-emerald-500" : status === "offline" ? "bg-slate-300" : "bg-amber-400")} aria-hidden />
      {status === "live" ? "Live" : status === "offline" ? "Live updates paused" : "Connecting…"}
    </span>
  );
}
