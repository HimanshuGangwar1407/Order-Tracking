import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, PageHeader } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import type { RateSlab } from "@/server/shipping/rate-card";
import { RateCardForm } from "./rate-card-form";

export const metadata: Metadata = { title: "Rate card" };

export default async function RateCardPage({ params }: PageProps<"/couriers/[id]/rate-card">) {
  await requirePagePermission("couriers.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await supabaseServer();
  const [{ data: courier }, { data: card }] = await Promise.all([db.from("couriers").select("id, name").eq("id", id).maybeSingle(), db.from("rate_cards").select("*").eq("courier_id", id).maybeSingle()]);
  if (!courier) notFound();
  const slabs = ((card?.slabs ?? []) as unknown as RateSlab[]).slice().sort((a, b) => a.zone.localeCompare(b.zone) || a.min_kg - b.min_kg);
  return (
    <div className="space-y-6">
      <PageHeader
        title={`${courier.name} rate card`}
        description={
          <>
            Your price list for {courier.name}. Send a Parcel uses it when {courier.name}&apos;s rate API fails (quotes labelled <strong>Estimated from rate card</strong>), and for delivery days when the API gives none.{" "}
            <Link href="/couriers" className="text-brand underline">Back to Couriers</Link>
          </>
        }
      />
      <Card title={card ? "Update" : "Upload"}>
        <RateCardForm courierId={courier.id} rules={{ cod_percent: Number(card?.cod_percent ?? 0), cod_min: Number(card?.cod_min ?? 0), fuel_percent: Number(card?.fuel_percent ?? 0), gst_percent: Number(card?.gst_percent ?? 18) }} hasCard={Boolean(card)} />
        <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
          <p className="font-medium text-slate-800">File format (CSV or Excel), one row per zone and weight slab:</p>
          <pre className="mt-1 overflow-x-auto">{"zone,min_kg,max_kg,price,extra_per_kg,days\nA,0,0.5,35,,1\nA,0.5,2,55,20,2\nD,0.5,2,90,40,6"}</pre>
          <p className="mt-1">
            price covers up to max_kg; above a zone&apos;s top slab, extra_per_kg applies per started kg. Zones: A same city (first 3 PIN digits), B same region (first 2 digits), C metro to metro, D rest of India, E North-East / J&amp;K / Andaman.
            Fuel is a % of freight; GST is a % of freight + COD + fuel; COD is the higher of the % of the COD amount and the minimum.
          </p>
        </div>
      </Card>
      {slabs.length ? (
        <Card title={`Current slabs (${slabs.length})`}>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-1.5 pr-4">Zone</th>
                  <th className="py-1.5 pr-4">Weight</th>
                  <th className="py-1.5 pr-4 text-right">Price</th>
                  <th className="py-1.5 pr-4 text-right">Extra / kg</th>
                  <th className="py-1.5 text-right">Days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {slabs.map((s, i) => (
                  <tr key={i}>
                    <td className="py-1.5 pr-4">{s.zone}</td>
                    <td className="py-1.5 pr-4">
                      {s.min_kg}–{s.max_kg} kg
                    </td>
                    <td className="py-1.5 pr-4 text-right tabular-nums">{formatMoney(s.price, "INR")}</td>
                    <td className="py-1.5 pr-4 text-right tabular-nums">{s.extra_per_kg ? formatMoney(s.extra_per_kg, "INR") : "—"}</td>
                    <td className="py-1.5 text-right tabular-nums">{s.days ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
