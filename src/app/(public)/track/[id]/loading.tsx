export default function Loading() {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10" aria-busy="true" aria-label="Loading">
      <div className="mx-auto max-w-3xl animate-pulse space-y-4">
        <div className="h-10 w-48 rounded bg-slate-200" />
        <div className="h-48 rounded-xl bg-white" />
        <div className="h-72 rounded-xl bg-white" />
      </div>
    </main>
  );
}
