import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EmptyState, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { requireUser } from "@/server/auth/session";
import { findShipmentByReference } from "@/server/shipments/queries";

export const metadata: Metadata = { title: "Track" };

export default async function TrackPage({ searchParams }: PageProps<"/track">) {
  await requireUser();
  const { ref } = await searchParams;
  const reference = typeof ref === "string" ? ref.trim() : "";

  let matches: { id: string }[] = [];
  if (reference) {
    matches = await findShipmentByReference(reference);
    if (matches.length === 1) redirect(`/shipments/${matches[0].id}`);
  }

  return (
    <div className="max-w-xl">
      <PageHeader title="Track a shipment" description="Enter an AWB, order number or invoice number." />
      <form className="flex gap-2" role="search">
        <input name="ref" defaultValue={reference} autoFocus placeholder="e.g. MCK123456789" aria-label="Reference" className={inputClasses} />
        <button className={buttonClasses.primary}>Track</button>
      </form>
      <div className="mt-6">
        {reference && matches.length === 0 ? (
          <EmptyState title={`Nothing found for "${reference}"`}>
            Try the <Link className="text-brand-700 underline" href={`/shipments?q=${encodeURIComponent(reference)}`}>shipment search</Link>, which also
            matches partial values, customer names and phone numbers.
          </EmptyState>
        ) : null}
        {matches.length > 1 ? (
          <EmptyState title="More than one shipment matches">
            <Link className="text-brand-700 underline" href={`/shipments?q=${encodeURIComponent(reference)}`}>
              See all matches
            </Link>
          </EmptyState>
        ) : null}
      </div>
    </div>
  );
}
