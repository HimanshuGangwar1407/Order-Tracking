import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { can } from "@/lib/permissions";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { shippingState } from "@/server/shopify/orders";
import { SendParcel, type ParcelPrefill } from "./send-parcel";

export const metadata: Metadata = { title: "Send a Parcel" };

export default async function SendPage({ searchParams }: PageProps<"/send">) {
  const user = await requireUser();
  const db = await supabaseServer();
  const sp = await searchParams;
  const shopifyOrderId = typeof sp.shopify_order === "string" && /^[0-9a-f-]{36}$/i.test(sp.shopify_order) ? sp.shopify_order : null;
  const [{ data: addresses }, { data: products }, { data: receivers }, { data: boxes }, order] = await Promise.all([
    db.from("pickup_addresses").select("id, name, city, postal_code, is_default").eq("is_active", true).order("is_default", { ascending: false }).order("name"),
    db.from("products").select("sku, name, unit_value").eq("is_demo", false).order("name").limit(1000),
    db.from("receivers").select("id, name, phone, email, address1, address2, city, state, postal_code").order("last_used_at", { ascending: false }).limit(50),
    db.from("box_presets").select("id, name, length_cm, width_cm, height_cm").order("sort_order").order("name"),
    shopifyOrderId ? db.from("shopify_orders").select("*, items:shopify_order_items(product_title, variant_title, sku, quantity, unit_price, unit_weight_kg)").eq("id", shopifyOrderId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const canBook = can(user.role, "shipments.write");
  const o = order.data;
  const prefill: ParcelPrefill | null = o
    ? {
        shopifyOrderId: o.id,
        orderName: o.name,
        state: shippingState(o),
        receiver: { name: o.customer_name ?? "", phone: o.phone ?? "", email: o.email ?? "", address1: o.address1 ?? "", address2: o.address2 ?? "", city: o.city ?? "", state: o.state ?? "", postal_code: (o.postal_code ?? "").replace(/\D/g, "").slice(0, 6) },
        items: (o.items ?? []).map((i) => ({ sku: i.sku ?? i.product_title, name: [i.product_title, i.variant_title].filter(Boolean).join(" – "), qty: i.quantity, unitValue: Number(i.unit_price) })),
        deadKg: o.total_weight_kg !== null ? Number(o.total_weight_kg) : null,
        paymentType: o.payment_type === "COD" ? "COD" : "PREPAID",
        codAmount: o.cod_amount !== null ? Number(o.cod_amount) : null,
        declaredValue: Number(o.total),
        orderNo: o.name.replace(/^#/, ""),
      }
    : null;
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
      {shopifyOrderId && !o ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">That Shopify order wasn&apos;t found. Open it again from Shopify Orders.</p> : null}
      <SendParcel
        key={o?.id ?? "blank"}
        addresses={addresses ?? []}
        products={(products ?? []).map((p) => ({ ...p, unit_value: p.unit_value === null ? null : Number(p.unit_value) }))}
        receivers={receivers ?? []}
        boxes={(boxes ?? []).map((b) => ({ id: b.id, name: b.name, length: Number(b.length_cm), width: Number(b.width_cm), height: Number(b.height_cm) }))}
        prefill={prefill}
        canBook={canBook}
      />
    </div>
  );
}
