import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { can } from "@/lib/permissions";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { SendParcel } from "./send-parcel";

export const metadata: Metadata = { title: "Send a Parcel" };

export default async function SendPage() {
  const user = await requireUser();
  const db = await supabaseServer();
  const [settings, { data: addresses }, { data: products }, { data: receivers }] = await Promise.all([
    getAppSettings(),
    db.from("pickup_addresses").select("id, name, city, postal_code, is_default").eq("is_active", true).order("is_default", { ascending: false }).order("name"),
    db.from("products").select("sku, name, unit_value").eq("is_demo", false).order("name").limit(1000),
    db.from("receivers").select("id, name, phone, email, address1, address2, city, state, postal_code").order("last_used_at", { ascending: false }).limit(50),
  ]);
  const canBook = can(user.role, "shipments.write");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Send a Parcel"
        description={
          <>
            Enter the parcel, compare live prices and delivery times from Delhivery, Ekart and Shipway, then book, print the label and schedule the pickup. Booked shipments are tracked automatically.{" "}
            {canBook ? (
              <Link href="/send/bulk" className="text-brand underline">
                Book many parcels from a CSV
              </Link>
            ) : null}
          </>
        }
      />
      <SendParcel addresses={addresses ?? []} products={(products ?? []).map((p) => ({ ...p, unit_value: p.unit_value === null ? null : Number(p.unit_value) }))} receivers={receivers ?? []} canBook={canBook} testMode={settings.testMode} />
    </div>
  );
}
