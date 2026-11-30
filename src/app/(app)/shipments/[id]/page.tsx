import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, DefinitionList, StatusBadge } from "@/components/ui";
import { Timeline } from "@/components/shipments/timeline";
import { countryName, formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { getShipment } from "@/server/shipments/queries";
import { daysInTransit } from "@/server/tracking/state";
import { RefreshTrackingButton } from "./refresh-button";

export const metadata: Metadata = { title: "Shipment" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ShipmentDetailPage({ params }: PageProps<"/shipments/[id]">) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [user, settings, s] = await Promise.all([requireUser(), getAppSettings(), getShipment(id)]);
  if (!s) notFound();
  const tz = settings.timezone;

  const transitDays = daysInTransit(s.dispatched_at, s.delivered_at);
  const unmapped = s.events.filter((e) => !e.status).length;
  const dimensions =
    s.length_cm && s.width_cm && s.height_cm ? `${s.length_cm} × ${s.width_cm} × ${s.height_cm} cm` : null;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/shipments" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="size-4" aria-hidden /> Shipments
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900">{s.awb ?? "No AWB yet"}</h1>
              <StatusBadge status={s.current_status} />
              {s.is_delayed && s.current_status !== "DELAYED" ? <StatusBadge status="DELAYED" /> : null}
              {s.courier?.adapter_key === "mock" ? (
                <span
                  className="rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-xs text-slate-500"
                  title="This courier is driven by the mock adapter: tracking is simulated, not from the courier's API."
                >
                  Simulated data
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {s.courier?.name ?? "No courier"} · Order {s.order_no}
              {s.invoice_no ? ` · Invoice ${s.invoice_no}` : ""}
            </p>
          </div>
          {s.awb && s.courier && can(user.role, "tracking.refresh") ? <RefreshTrackingButton shipmentId={s.id} /> : null}
        </div>
      </div>

      {/* Delivery summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Dispatched", formatDate(s.dispatched_at, tz)],
          ["Expected delivery", formatDate(s.edd, tz)],
          ["Delivered", s.delivered_at ? formatDateTime(s.delivered_at, tz) : "—"],
          ["Days in transit", transitDays === null ? "—" : `${transitDays} day${transitDays === 1 ? "" : "s"}`],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">{label}</p>
            <p className="mt-1 text-sm font-semibold text-slate-900">{value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card
          title="Tracking history"
          actions={
            unmapped ? (
              <span className="text-xs text-slate-500" title="Courier statuses missing from the mapping file">
                {unmapped} unmapped
              </span>
            ) : null
          }
        >
          {s.last_location ? (
            <p className="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
              Last known location: <span className="font-medium">{s.last_location}</span>
              {s.last_event_at ? ` · ${formatDateTime(s.last_event_at, tz)}` : ""}
            </p>
          ) : null}
          <Timeline events={s.events} timeZone={tz} />
        </Card>

        <div className="space-y-6">
          <Card title="Recipient">
            <DefinitionList
              items={[
                ["Name", s.ship_to_name],
                ["Phone", s.ship_to_phone],
                ["Email", s.ship_to_email],
                [
                  "Address",
                  <span key="a">
                    {s.ship_to_address1 ? (
                      <>
                        {s.ship_to_address1}
                        {s.ship_to_address2 ? <>, {s.ship_to_address2}</> : null}
                        <br />
                      </>
                    ) : null}
                    {[s.ship_to_city, s.ship_to_state].filter(Boolean).join(", ")} {s.ship_to_postal_code ?? ""}
                    {s.ship_to_city || s.ship_to_postal_code ? <br /> : null}
                    {countryName(s.ship_to_country)}
                  </span>,
                ],
                ["Customer", s.customer ? `${s.customer.name}${s.customer.company ? ` (${s.customer.company})` : ""}` : null],
              ]}
            />
          </Card>

          <Card title="Shipment">
            <DefinitionList
              items={[
                ["Payment", s.payment_type === "COD" ? `COD · ${formatMoney(s.cod_amount, s.currency)}` : "Prepaid"],
                ["Declared value", formatMoney(s.declared_value, s.currency)],
                ["Weight", s.weight_kg ? `${s.weight_kg} kg` : null],
                ["Dimensions", dimensions],
                ["Delivery attempts", String(s.attempt_count)],
                ["Created", formatDateTime(s.created_at, tz)],
              ]}
            />
          </Card>

          <Card title={`Products (${s.items.length})`}>
            {s.items.length ? (
              <ul className="divide-y divide-slate-100 text-sm">
                {s.items.map((item) => (
                  <li key={item.id} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900">{item.name}</p>
                      <p className="text-xs text-slate-500">
                        SKU {item.sku}
                        {item.batch_no ? ` · Batch ${item.batch_no}` : ""}
                      </p>
                    </div>
                    <span className="shrink-0 tabular-nums text-slate-700">× {item.qty}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No products recorded.</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
