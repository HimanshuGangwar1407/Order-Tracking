"use client";

export default function TrackingError({ reset }: { reset: () => void }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="max-w-sm rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">Tracking is temporarily unavailable</h1>
        <p className="mt-1 text-sm text-slate-600">Please try again in a moment.</p>
        <button type="button" onClick={() => reset()} className="mt-4 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white">
          Try again
        </button>
      </div>
    </main>
  );
}
