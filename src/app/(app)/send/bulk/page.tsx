import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { BULK_TEMPLATE } from "@/server/shipping/bulk";
import { BulkBooking } from "./bulk-booking";

export const metadata: Metadata = { title: "Bulk booking" };

export default async function BulkBookingPage() {
  await requirePagePermission("shipments.write");
  const db = await supabaseServer();
  const [settings, { data: addresses }, { data: couriers }] = await Promise.all([
    getAppSettings(),
    db.from("pickup_addresses").select("id, name, is_default").eq("is_active", true).order("is_default", { ascending: false }).order("name"),
    db.from("couriers").select("id, name").eq("is_enabled", true).neq("adapter_key", "mock").order("name"),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Bulk booking"
        description={
          <>
            Upload many parcels at once, get live rates for each, pick a courier per parcel by your rule, book them all, then print every label in one PDF. Rows with the same order no. are one parcel with several products.{" "}
            <Link href="/send" className="text-brand underline">Single parcel</Link>
          </>
        }
      />
      {addresses?.length ? (
        <BulkBooking addresses={addresses} couriers={couriers ?? []} testMode={settings.testMode} template={BULK_TEMPLATE} />
      ) : (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Add a pickup address first: <Link href="/settings/pickup-addresses" className="underline">Settings → Pickup addresses</Link>.
        </p>
      )}
    </div>
  );
}
