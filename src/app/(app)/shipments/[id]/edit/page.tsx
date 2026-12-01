import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { ShipmentForm } from "@/components/shipments/shipment-form";
import type { ShipmentFormValues } from "@/components/shipments/shipment-form-values";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { courierChoices } from "@/server/shipments/couriers";
import { updateShipmentAction } from "../../form-actions";

export const metadata: Metadata = { title: "Edit shipment" };

export default async function EditShipmentPage({ params }: PageProps<"/shipments/[id]/edit">) {
  await requirePagePermission("shipments.write");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await supabaseServer();
  const [{ data: s }, couriers, { data: products }] = await Promise.all([
    db.from("shipments").select("*, customer:customers(company), items:shipment_items(sku, name, batch_no, qty)").eq("id", id).maybeSingle(),
    courierChoices(),
    db.from("products").select("sku, name").order("sku").limit(1000),
  ]);
  if (!s) notFound();
  const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const initial: ShipmentFormValues = {
    mode: s.awb ? "track" : "draft",
    courier_id: str(s.courier_id),
    awb: str(s.awb),
    order_no: s.order_no,
    invoice_no: str(s.invoice_no),
    customer_name: str(s.ship_to_name),
    customer_company: str(s.customer?.company),
    phone: str(s.ship_to_phone),
    email: str(s.ship_to_email),
    address1: str(s.ship_to_address1),
    address2: str(s.ship_to_address2),
    city: str(s.ship_to_city),
    state: str(s.ship_to_state),
    postal_code: str(s.ship_to_postal_code),
    country: s.ship_to_country,
    weight_kg: str(s.weight_kg),
    length_cm: str(s.length_cm),
    width_cm: str(s.width_cm),
    height_cm: str(s.height_cm),
    declared_value: str(s.declared_value),
    currency: s.currency,
    payment_type: s.payment_type,
    cod_amount: str(s.cod_amount),
    items: s.items.length ? s.items.map((i) => ({ sku: i.sku, name: i.name, batch_no: str(i.batch_no), qty: String(i.qty) })) : [{ sku: "", name: "", batch_no: "", qty: "1" }],
  };
  // Couriers not in the active list (e.g. disabled) still need to show for an existing shipment.
  const list = couriers.some((c) => c.id === s.courier_id) || !s.courier_id ? couriers : [...couriers, { id: s.courier_id, code: "", name: "Current courier", configured: false, canBook: false, canCancel: false, canLabel: false }];

  return (
    <div>
      <Link href={`/shipments/${id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" aria-hidden /> Back to shipment
      </Link>
      <PageHeader title={`Edit ${s.awb ?? s.order_no}`} description="Changes are recorded in the shipment's activity log." />
      <ShipmentForm couriers={list} products={products ?? []} initial={initial} editing awbLocked={s.booked_via_api} submit={updateShipmentAction.bind(null, id)} />
    </div>
  );
}
