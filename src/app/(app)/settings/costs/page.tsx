import type { Metadata } from "next";
import Link from "next/link";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { CostForm, DeleteCostButton } from "./costs-ui";

export const metadata: Metadata = { title: "Costs" };

export default async function CostsPage() {
  await requirePagePermission("settings.manage");
  const db = await supabaseServer();
  const { data: costs } = await db.from("other_costs").select("id, month, category, amount, note").order("month", { ascending: false }).order("category").limit(1000);
  const months = new Map<string, number>();
  for (const c of costs ?? []) months.set(c.month, (months.get(c.month) ?? 0) + Number(c.amount));
  return (
    <div className="space-y-6">
      <PageHeader
        title="Other costs"
        description={
          <>
            Monthly costs besides products and shipping (packaging, staff, marketing, rent…). Analytics subtracts them from gross profit for net profit and ROI. They aren&apos;t split by courier, product or region.{" "}
            <Link href="/settings" className="text-brand underline">Back to Settings</Link>
          </>
        }
      />
      <Card title="Add or update a month's cost">
        <CostForm categories={[...new Set(["Packaging", "Staff", "Marketing", "Rent", "Software", ...(costs ?? []).map((c) => c.category)])]} />
      </Card>
      <Card title="Entered costs">
        {costs?.length ? (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Month</th>
                  <th className="py-2 pr-4">Category</th>
                  <th className="py-2 pr-4 text-right">Amount</th>
                  <th className="py-2 pr-4">Note</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(costs ?? []).map((c, i, all) => (
                  <tr key={c.id}>
                    <td className="py-1.5 pr-4">{i === 0 || all[i - 1]!.month !== c.month ? `${new Date(`${c.month}T12:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })} (total ${formatMoney(months.get(c.month) ?? 0, "INR")})` : ""}</td>
                    <td className="py-1.5 pr-4">{c.category}</td>
                    <td className="py-1.5 pr-4 text-right tabular-nums">{formatMoney(Number(c.amount), "INR")}</td>
                    <td className="py-1.5 pr-4 text-xs text-slate-600">{c.note ?? ""}</td>
                    <td className="py-1.5 text-right">
                      <DeleteCostButton id={c.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No other costs yet">Without them, net profit equals gross profit.</EmptyState>
        )}
      </Card>
    </div>
  );
}
