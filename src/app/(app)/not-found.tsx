import Link from "next/link";
import { buttonClasses } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
      <h1 className="text-lg font-semibold text-slate-900">Not found</h1>
      <p className="mt-1 text-sm text-slate-600">This shipment or page doesn&apos;t exist, or it was removed.</p>
      <div className="mt-4 flex justify-center gap-2">
        <Link href="/shipments" className={buttonClasses.primary}>
          Shipments
        </Link>
        <Link href="/track" className={buttonClasses.secondary}>
          Track a shipment
        </Link>
      </div>
    </div>
  );
}
