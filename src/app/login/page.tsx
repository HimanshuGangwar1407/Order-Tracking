import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next } = await searchParams;
  const brand = process.env.NEXT_PUBLIC_BRAND_NAME || "Your Company";
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-xl bg-brand text-lg font-bold text-white">
            {brand.charAt(0)}
          </div>
          <h1 className="text-lg font-semibold text-slate-900">{brand}</h1>
          <p className="text-sm text-slate-500">Shipment tracking</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <LoginForm next={typeof next === "string" ? next : undefined} />
        </div>
        <p className="mt-6 text-center text-xs text-slate-500">Accounts are created by an administrator.</p>
      </div>
    </main>
  );
}
