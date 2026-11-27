"use client";

import { useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";
import clsx from "clsx";
import { buttonClasses } from "@/components/ui";
import { refreshTrackingAction, type RefreshState } from "./actions";

export function RefreshTrackingButton({ shipmentId }: { shipmentId: string }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<RefreshState>({});

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        className={buttonClasses.secondary}
        disabled={pending}
        onClick={() => startTransition(async () => setResult(await refreshTrackingAction(shipmentId)))}
      >
        <RefreshCw className={clsx("size-4", pending && "animate-spin")} aria-hidden />
        {pending ? "Refreshing…" : "Refresh tracking"}
      </button>
      {result.message ? (
        <p role="status" className={clsx("text-xs", result.ok ? "text-slate-500" : "text-red-600")}>
          {result.message}
        </p>
      ) : null}
    </div>
  );
}
