"use client";

import { useState, useTransition } from "react";
import { PlugZap } from "lucide-react";
import clsx from "clsx";
import { buttonClasses } from "@/components/ui";
import { testCourierConnectionAction, type TestConnectionState } from "./actions";

export function TestConnectionButton({ courierId, disabled }: { courierId: string; disabled?: boolean }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<TestConnectionState>({});

  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <button
        type="button"
        className={clsx(buttonClasses.secondary, "px-2.5 py-1.5 text-xs")}
        disabled={pending || disabled}
        onClick={() => startTransition(async () => setResult(await testCourierConnectionAction(courierId)))}
      >
        <PlugZap className={clsx("size-3.5", pending && "animate-pulse")} aria-hidden />
        {pending ? "Testing…" : "Test connection"}
      </button>
      {result.message ? (
        <p role="status" className={clsx("max-w-72 text-xs [overflow-wrap:anywhere] sm:text-right", result.ok ? "text-emerald-700" : "text-red-600")}>
          {result.message}
        </p>
      ) : null}
    </div>
  );
}
