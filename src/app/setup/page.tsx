import { redirect } from "next/navigation";
import { connection } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";

export default async function SetupPage() {
  await connection(); // evaluate at request time, not build time
  if (isSupabaseConfigured()) redirect("/dashboard");
  return (
    <main className="mx-auto max-w-2xl px-4 py-16">
      <h1 className="text-xl font-semibold text-slate-900">Finish setup</h1>
      <p className="mt-2 text-sm text-slate-600">The app is running but isn&apos;t connected to Supabase yet.</p>
      <ol className="mt-6 list-decimal space-y-3 pl-5 text-sm text-slate-700">
        <li>
          Copy <code className="rounded bg-slate-100 px-1">.env.example</code> to{" "}
          <code className="rounded bg-slate-100 px-1">.env.local</code> and fill in the Supabase URL, publishable key and
          secret key.
        </li>
        <li>
          Run <code className="rounded bg-slate-100 px-1">npm run db:link</code> and{" "}
          <code className="rounded bg-slate-100 px-1">npm run db:migrate</code>.
        </li>
        <li>
          Run <code className="rounded bg-slate-100 px-1">npm run db:seed</code> for demo users and shipments.
        </li>
        <li>Restart the dev server.</li>
      </ol>
    </main>
  );
}
