import type { Metadata } from "next";
import { BrandMark } from "@/components/brand";
import { getPublicBranding } from "@/server/settings";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, reset } = await searchParams;
  const brand = await getPublicBranding();
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12" style={{ "--brand": brand.brandColor } as React.CSSProperties}>
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <BrandMark name={brand.companyName} logoUrl={brand.logoUrl} size="lg" />
          <h1 className="mt-3 text-lg font-semibold text-slate-900">{brand.companyName}</h1>
          <p className="text-sm text-slate-500">Shipment tracking</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <LoginForm next={typeof next === "string" ? next : undefined} resetMode={reset === "1"} />
        </div>
        <p className="mt-6 text-center text-xs text-slate-500">Accounts are created by an administrator.</p>
      </div>
    </main>
  );
}
