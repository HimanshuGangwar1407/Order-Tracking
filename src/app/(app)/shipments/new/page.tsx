import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { listAddableCouriers } from "@/server/shipments/add";
import { AddShipments } from "./add-shipments";

export const metadata: Metadata = { title: "Add shipments" };
// Adding fetches tracking from the couriers right away.
export const maxDuration = 60;

export default async function AddShipmentsPage() {
  await requirePagePermission("shipments.write");
  const couriers = await listAddableCouriers(await supabaseServer());

  return (
    <div>
      <Link href="/shipments" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" aria-hidden /> Shipments
      </Link>
      <PageHeader
        title="Add shipments"
        description="Add parcels by their tracking ID (AWB). The app fetches the status from the courier straight away and keeps it updated."
      />
      <AddShipments couriers={couriers} />
    </div>
  );
}
