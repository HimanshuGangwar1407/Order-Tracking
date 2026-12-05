import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requirePagePermission } from "@/server/auth/session";
import { normalise } from "@/server/analytics/address";
import { MappingForm } from "../data-ui";

export const metadata: Metadata = { title: "Map phone-order products" };

/**
 * Phone orders carry the product as free text (courier shipment description). Map each description
 * to one of your Shopify products once; the product sales table then counts them together.
 */
export default async function ProductMappingPage() {
  await requirePagePermission("settings.manage");
  const db = supabaseAdmin();
  const [{ data: linked }, { data: mappings }, { data: shopItems }, { data: items }] = await Promise.all([
    db.from("order_links").select("shipment_id").neq("status", "REJECTED"),
    db.from("product_mappings").select("description_key, sku, product_title"),
    db.from("shopify_order_items").select("sku, product_title, variant_title").limit(10_000),
    db.from("shipment_items").select("shipment_id, name, sku, qty, shipment:shipments!inner(is_demo, current_status)").eq("shipment.is_demo", false).neq("shipment.current_status", "CANCELLED").limit(20_000),
  ]);
  const website = new Set((linked ?? []).map((l) => l.shipment_id));
  const descriptions = new Map<string, { text: string; units: number }>();
  for (const i of items ?? []) {
    if (website.has(i.shipment_id)) continue; // website orders take their products from Shopify
    const text = (i.name ?? i.sku).trim();
    const key = normalise(text);
    const d = descriptions.get(key) ?? { text, units: 0 };
    d.units += i.qty;
    descriptions.set(key, d);
  }
  const map = new Map((mappings ?? []).map((m) => [m.description_key, m]));
  const products = [
    ...new Map(
      (shopItems ?? []).map((p) => {
        const title = p.variant_title ? `${p.product_title} (${p.variant_title})` : p.product_title;
        return [`${p.sku ?? ""}|${title}`, { value: `${p.sku ?? ""}|${title}`, label: p.sku ? `${title} · ${p.sku}` : title }];
      }),
    ).values(),
  ].sort((a, b) => a.label.localeCompare(b.label));
  const rows = [...descriptions].sort((a, b) => b[1].units - a[1].units);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Map phone-order products"
        description={
          <>
            Direct / phone orders name their products in the courier shipment (free text). Map each description to one of your Shopify products once; it is remembered for future orders.{" "}
            <Link href="/analytics" className="text-brand underline">
              Back to Analytics
            </Link>
          </>
        }
      />
      <Card title={`Descriptions on phone orders (${rows.length})`}>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Description on the shipment</th>
                  <th className="py-2 pr-4 text-right font-medium">Units</th>
                  <th className="py-2 font-medium">Your product</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(([key, d]) => {
                  const m = map.get(key);
                  return (
                    <tr key={key} className="align-top">
                      <td className="py-1.5 pr-4">{d.text}</td>
                      <td className="py-1.5 pr-4 text-right tabular-nums">{d.units}</td>
                      <td className="py-1.5">
                        <MappingForm description={d.text} current={m ? `${m.sku ?? ""}|${m.product_title}` : null} products={products} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">No phone-order products yet.</p>
        )}
      </Card>
    </div>
  );
}
