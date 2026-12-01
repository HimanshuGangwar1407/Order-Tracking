import type { Metadata } from "next";
import Link from "next/link";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import { getCourierEnvStatus } from "@/lib/couriers/env";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { AddressCard, AddressForm, type AddressView, type CourierView } from "./pickup-ui";

export const metadata: Metadata = { title: "Pickup addresses" };

const REF_HINT: Record<string, string> = {
  shipway: "Shipway warehouse id, e.g. 110452",
  delhivery: "Warehouse name exactly as registered with Delhivery",
  ekart: "Address alias as registered with Ekart",
};

export default async function PickupAddressesPage() {
  await requirePagePermission("settings.manage");
  const db = await supabaseServer();
  const [settings, { data: addresses }, { data: couriers }] = await Promise.all([
    getAppSettings(),
    db.from("pickup_addresses").select("*").eq("is_active", true).order("is_default", { ascending: false }).order("name"),
    db.from("couriers").select("id, name, adapter_key, settings").eq("is_enabled", true).neq("adapter_key", "mock").order("name"),
  ]);
  const courierViews: CourierView[] = (couriers ?? []).flatMap((c) => {
    const def = findCourierDefinition(c.adapter_key);
    if (!def || !getCourierEnvStatus(def).configured) return [];
    try {
      const a = createConfiguredAdapter(c.adapter_key, (c.settings ?? {}) as Record<string, unknown>);
      return [{ id: c.id, name: c.name, adapterKey: c.adapter_key, canRegister: Boolean(a.registerPickupAddress), canList: Boolean(a.listPickupAddresses), refHint: REF_HINT[c.adapter_key] ?? "Reference at the courier" }];
    } catch {
      return [];
    }
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pickup addresses"
        description={
          <>
            Where couriers collect parcels. Each address must be known to a courier before booking: <strong>Link existing</strong> if it is already set up in the courier account (no change there), or{" "}
            <strong>Register</strong> to create it through the courier&apos;s API{settings.testMode ? " (test mode: only recorded as a test registration)" : ""}. <Link href="/settings" className="text-brand underline">Back to Settings</Link>
          </>
        }
      />
      {(addresses ?? []).length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {(addresses ?? []).map((a) => (
            <AddressCard key={a.id} address={a as unknown as AddressView} couriers={courierViews} testMode={settings.testMode} />
          ))}
        </div>
      ) : (
        <EmptyState title="No pickup addresses yet">Add your warehouse below, then link or register it with each courier.</EmptyState>
      )}
      <Card title="Add a pickup address">
        <AddressForm />
      </Card>
    </div>
  );
}
