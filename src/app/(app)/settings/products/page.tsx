import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { ProductRow, ProductsUpload } from "./products-ui";

export const metadata: Metadata = { title: "Products" };

const TEMPLATE = "sku,name,cost_price,selling_price,category,gst_percent\nVIT-C,Vitamin C 500mg,120,499,Vitamins,18\n";

export default async function ProductsSettingsPage() {
  await requirePagePermission("settings.manage");
  const db = await supabaseServer();
  const { data: products } = await db.from("products").select("id, sku, name, cost_price, selling_price, unit_value, category, gst_percent").eq("is_demo", false).order("name").limit(2000);
  const missing = (products ?? []).filter((p) => p.cost_price === null).length;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Products"
        description={
          <>
            Cost price (purchase / manufacturing), selling price, category and GST rate per product, used by Analytics for product cost, contribution, profit and ROI.{" "}
            <Link href="/settings" className="text-brand underline">Back to Settings</Link>
          </>
        }
      />
      {missing ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{missing} of {products?.length ?? 0} products have no cost price yet: they count as ₹0 cost in profit and ROI.</p> : null}
      <Card title="Bulk upload (CSV or Excel)">
        <ProductsUpload />
        <p className="mt-2 text-xs text-slate-500">
          Columns: sku (required), name, cost_price, selling_price, category, gst_percent. Empty cells leave the value as it is; new SKUs are added.{" "}
          <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`} download="products-template.csv" className="text-brand underline">
            Download the template
          </a>
        </p>
      </Card>
      <Card title={`Products (${products?.length ?? 0})`}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-3">Product</th>
                <th className="py-2 pr-3">Cost price (₹)</th>
                <th className="py-2 pr-3">Selling price (₹)</th>
                <th className="py-2 pr-3">Category</th>
                <th className="py-2 pr-3">GST %</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(products ?? []).map((p) => (
                <ProductRow key={p.id} product={{ ...p, cost_price: p.cost_price === null ? null : Number(p.cost_price), selling_price: p.selling_price === null ? null : Number(p.selling_price ?? p.unit_value), gst_percent: p.gst_percent === null ? null : Number(p.gst_percent) }} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
