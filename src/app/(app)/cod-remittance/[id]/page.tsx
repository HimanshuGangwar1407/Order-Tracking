import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import clsx from "clsx";
import { Card, DefinitionList, PageHeader } from "@/components/ui";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Remittance" };

const inr = (n: number | string | null) => (n === null ? "—" : formatMoney(Number(n), "INR"));

export default async function RemittancePage({ params }: PageProps<"/cod-remittance/[id]">) {
  await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await supabaseServer();
  const tz = (await getAppSettings()).timezone;
  const [{ data: r }, { data: items }] = await Promise.all([
    db.from("remittances").select("*, courier:couriers(name)").eq("id", id).maybeSingle(),
    db
      .from("remittance_items")
      .select("id, awb, order_no, cod_amount, delivered_on, shipment:shipments(id, awb, order_no, current_status, courier:couriers(name), cod:cod_records(amount, remittance_id))")
      .eq("remittance_id", id)
      .order("awb")
      .limit(10_000),
  ]);
  if (!r) notFound();
  const day = (d: string | null) => (d ? formatDate(`${d}T12:00:00+05:30`, tz) : "—");
  const deductions = Number(r.freight_deduction) + Number(r.cod_charges) + Number(r.rto_charges) + Number(r.other_deductions);
  const warnings = ((r.raw as { warnings?: string[] } | null)?.warnings ?? []).slice(0, 20);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${r.courier?.name ?? "Courier"} remittance ${r.remittance_ref}`}
        description={
          <Link href="/cod-remittance?tab=remittances" className="text-brand underline">
            All remittances
          </Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Payout">
          <DefinitionList
            items={[
              ["Remittance / batch ID", r.remittance_ref],
              ["UTR / bank reference", r.utr ?? "—"],
              ["Remittance date", day(r.remitted_on)],
              ["Status", r.status === "REMITTED" ? "Remitted" : r.status === "PROCESSING" ? "Processing" : "Pending"],
              ["Received in bank", r.bank_received_on ? `${day(r.bank_received_on)} · ${inr(r.bank_amount)}${r.bank_reference ? ` (ref ${r.bank_reference})` : ""}` : "Not matched to a bank statement"],
              ["Imported", `${formatDateTime(r.imported_at, tz)} · ${r.source === "report" ? "from the courier's report" : r.source}`],
            ]}
          />
        </Card>
        <Card title="Amounts">
          <DefinitionList
            items={[
              ["Gross COD", inr(r.gross_amount)],
              ["Freight", `− ${inr(r.freight_deduction)}`],
              ["COD charges", `− ${inr(r.cod_charges)}`],
              ["RTO charges", `− ${inr(r.rto_charges)}`],
              ["Other deductions", `− ${inr(r.other_deductions)}`],
              ["Total deductions", `− ${inr(deductions)}`],
              [<strong key="n">Net paid</strong>, <strong key="v">{inr(r.net_amount)}</strong>],
            ]}
          />
          {r.bank_amount !== null && Math.abs(Number(r.bank_amount) - Number(r.net_amount)) > 1 ? (
            <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">The bank credited {inr(r.bank_amount)}, not the net {inr(r.net_amount)}.</p>
          ) : null}
        </Card>
      </div>
      {warnings.length ? (
        <Card title="Notes from the report">
          <ul className="list-disc space-y-1 pl-5 text-sm text-amber-900">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card title={`Shipments in this remittance (${items?.length ?? 0})`}>
        {items?.length ? (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-4">AWB</th>
                  <th className="py-2 pr-4">Order</th>
                  <th className="py-2 pr-4">Carried by</th>
                  <th className="py-2 pr-4">Delivered</th>
                  <th className="py-2 pr-4 text-right">COD remitted</th>
                  <th className="py-2 text-right">Our COD amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((it) => {
                  const cod = Array.isArray(it.shipment?.cod) ? it.shipment?.cod[0] : it.shipment?.cod;
                  const ours = cod ? Number(cod.amount) : null;
                  const differs = ours !== null && it.cod_amount !== null && Math.abs(ours - Number(it.cod_amount)) > 1;
                  const paidElsewhere = cod?.remittance_id && cod.remittance_id !== id;
                  return (
                    <tr key={it.id}>
                      <td className="py-2 pr-4">
                        {it.shipment ? (
                          <Link href={`/shipments/${it.shipment.id}`} className="font-medium text-brand-700 hover:underline">
                            {it.awb}
                          </Link>
                        ) : (
                          <span>
                            {it.awb} <span className="text-xs text-amber-700">not in the app</span>
                          </span>
                        )}
                        {paidElsewhere ? <div className="text-xs text-red-700">Already paid in another remittance: not counted again</div> : null}
                      </td>
                      <td className="py-2 pr-4">{it.order_no ?? it.shipment?.order_no ?? "—"}</td>
                      <td className="py-2 pr-4">{it.shipment?.courier?.name ?? "—"}</td>
                      <td className="py-2 pr-4 text-xs">{day(it.delivered_on)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{inr(it.cod_amount)}</td>
                      <td className={clsx("py-2 text-right tabular-nums", differs && "font-medium text-red-700")}>{ours === null ? "—" : inr(ours)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">The courier&apos;s report listed totals only, without shipments.</p>
        )}
      </Card>
    </div>
  );
}
