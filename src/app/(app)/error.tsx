"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { buttonClasses } from "@/components/ui";

/** Shown when a page fails to load: the app shell stays, with a retry. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto max-w-lg rounded-xl border border-red-200 bg-white p-6 text-center shadow-sm">
      <AlertTriangle className="mx-auto size-8 text-red-500" aria-hidden />
      <h1 className="mt-3 text-lg font-semibold text-slate-900">This page couldn&apos;t be loaded</h1>
      <p className="mt-1 text-sm text-slate-600">Something went wrong while loading the data. It&apos;s usually temporary: try again in a moment.</p>
      {error.digest ? <p className="mt-2 text-xs text-slate-400">Reference: {error.digest}</p> : null}
      <div className="mt-4 flex justify-center gap-2">
        <button type="button" className={buttonClasses.primary} onClick={() => reset()}>
          Try again
        </button>
        <Link href="/dashboard" className={buttonClasses.secondary}>
          Go to the dashboard
        </Link>
      </div>
    </div>
  );
}
