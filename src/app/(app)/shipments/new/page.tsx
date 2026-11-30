import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { ShipmentForm } from "@/components/shipments/shipment-form";
import { EMPTY_FORM } from "@/components/shipments/shipment-form-values";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { courierChoices } from "@/server/shipments/couriers";
import { createShipmentAction } from "../form-actions";
import { AddShipments } from "./add-shipments";

export const metadata: Metadata = { title: "New shipment" };
// Booking and tracking call the couriers right away.
export const maxDuration = 60;

export default async function NewShipmentPage({ searchParams }: PageProps<"/shipments/new">) {
  await requirePagePermission("shipments.write");
  const { tab } = await searchParams;
  const db = await supabaseServer();
  const [couriers, { data: products }] = await Promise.all([courierChoices(), db.from("products").select("sku, name").order("sku").limit(1000)]);
  const awbTab = tab === "awb";

  return (
    <div>
      <Link href="/shipments" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" aria-hidden /> Shipments
      </Link>
      <PageHeader title="New shipment" description="Create a shipment and book it with the courier, or add parcels you already booked by their tracking ID." />
      <nav className="mb-6 flex gap-1 border-b border-slate-200 text-sm" aria-label="How to add">
        {[
          { href: "/shipments/new", label: "Create shipment", active: !awbTab },
          { href: "/shipments/new?tab=awb", label: "Add by tracking ID", active: awbTab },
          { href: "/shipments/import", label: "Import spreadsheet", active: false },
        ].map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={clsx("-mb-px border-b-2 px-3 py-2 font-medium", t.active ? "border-brand text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800")}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {awbTab ? (
        <AddShipments couriers={couriers.map((c) => ({ id: c.id, name: c.name }))} />
      ) : (
        <ShipmentForm
          couriers={couriers}
          products={products ?? []}
          initial={{ ...EMPTY_FORM, courier_id: couriers.length === 1 ? couriers[0]!.id : "", mode: couriers.some((c) => c.canBook) ? "book" : "track" }}
          submit={createShipmentAction}
        />
      )}
    </div>
  );
}
