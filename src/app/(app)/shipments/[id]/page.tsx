import type { Metadata } from "next";
import { appUrl } from "@/lib/app-url";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import clsx from "clsx";
import { Card, DefinitionList, StatusBadge } from "@/components/ui";
import { Timeline } from "@/components/shipments/timeline";
import { RouteMap, type MapPoint } from "@/components/shipments/route-map";
import { countryName, formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { findPlace, locateText } from "@/lib/geo/places";
import { can } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { auditChanges, describeAction } from "@/server/audit/changes";
import { requireUser } from "@/server/auth/session";
import { TYPE_LABELS, type ExceptionType } from "@/server/exceptions/engine";
import { getAppSettings } from "@/server/settings";
import { courierChoices } from "@/server/shipments/couriers";
import { getShipment } from "@/server/shipments/queries";
import { daysInTransit } from "@/server/tracking/state";
import { RTO_REASONS } from "@/lib/returns";
import { CodPanel, NotesPanel, PodForm, ReportException, RtoPanel, ShipmentActions } from "./detail-panels";
import { RefreshTrackingButton } from "./refresh-button";
import { BookingActions } from "@/app/(app)/send/booking-panel";

export const metadata: Metadata = { title: "Shipment" };
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCE_TEXT: Record<string, string> = { shipway: "imported from Shipway", delhivery: "imported from Delhivery", ekart: "imported from Ekart", report: "imported from a courier report", awb_list: "added from an AWB list", spreadsheet: "imported from a spreadsheet" };
const FINAL = new Set(["DELIVERED", "RTO_DELIVERED", "CANCELLED", "LOST"]);
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
/** Today (yyyy-mm-dd, IST), for comparing with expected remittance dates. */
const istToday = (now = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(now));

/** "On time" / "2 days late" / "3 days overdue" against the expected delivery date. */
function compareWithEdd(eddDate: string | null, deliveredAt: string | null, status: string, now = Date.now()) {
  if (!eddDate) return null;
  const edd = Date.parse(`${eddDate}T23:59:59+05:30`);
  if (deliveredAt) {
    const diff = Math.ceil((Date.parse(deliveredAt) - edd) / 86_400_000);
    return diff <= 0 ? { text: "On time", tone: "text-green-700" } : { text: `${diff} day${diff === 1 ? "" : "s"} late`, tone: "text-amber-700" };
  }
  if (!FINAL.has(status) && now > edd) {
    const diff = Math.ceil((now - edd) / 86_400_000);
    return { text: `${diff} day${diff === 1 ? "" : "s"} overdue`, tone: "text-red-700" };
  }
  return null;
}

export default async function ShipmentDetailPage({ params, searchParams }: PageProps<"/shipments/[id]">) {
  const { id } = await params;
  const { notice } = await searchParams;
  if (!UUID.test(id)) notFound();
  const [user, settings, s] = await Promise.all([requireUser(), getAppSettings(), getShipment(id)]);
  if (!s) notFound();
  const tz = settings.timezone;
  const db = await supabaseServer();
  const system = supabaseAdmin();
  const canWrite = can(user.role, "shipments.write");

  const pod = one(s.pod);
  const cod = one(s.cod);
  const rto = one(s.rto);
  const [{ data: people }, { data: activity }, couriers, podUrls] = await Promise.all([
    db.from("profiles").select("id, full_name, email"),
    can(user.role, "audit.read")
      ? db
          .from("audit_log")
          .select("id, actor_id, actor_type, action, entity, before, after, meta, created_at")
          .or(`entity_id.eq.${id},after->>shipment_id.eq.${id},before->>shipment_id.eq.${id}`)
          .order("created_at", { ascending: false })
          .limit(30)
      : Promise.resolve({ data: null }),
    canWrite ? courierChoices() : Promise.resolve([]),
    Promise.all(
      [pod?.signature_path, pod?.photo_path].map(async (p) => (p ? (await system.storage.from("pods").createSignedUrl(p, 3600)).data?.signedUrl ?? null : null)),
    ),
  ]);
  const names = new Map((people ?? []).map((p) => [p.id, p.full_name || p.email]));
  const aggregatorName = s.aggregator_courier_id ? ((await db.from("couriers").select("name").eq("id", s.aggregator_courier_id).maybeSingle()).data?.name ?? null) : null;
  const pickupName = s.pickup_address_id ? ((await db.from("pickup_addresses").select("name").eq("id", s.pickup_address_id).maybeSingle()).data?.name ?? null) : null;

  const transitDays = daysInTransit(s.dispatched_at, s.delivered_at);
  const unmapped = s.events.filter((e) => !e.status).length;
  const dimensions = s.length_cm && s.width_cm && s.height_cm ? `${s.length_cm} × ${s.width_cm} × ${s.height_cm} cm` : null;
  const eddVsActual = compareWithEdd(s.edd, s.delivered_at, s.current_status);

  // Map: scans (oldest → newest) with coordinates or a known city in the location text.
  const scanPoints: MapPoint[] = [];
  for (const e of [...s.events].reverse()) {
    const ll = e.lat !== null && e.lng !== null ? { lat: e.lat, lng: e.lng } : locateText(e.location);
    if (!ll) continue;
    const prev = scanPoints.at(-1);
    if (prev && Math.abs(prev.lat - ll.lat) < 0.01 && Math.abs(prev.lng - ll.lng) < 0.01) continue;
    scanPoints.push({ lat: ll.lat, lng: ll.lng, label: `${e.location ?? ""} · ${formatDateTime(e.occurred_at, tz)}`, kind: "scan" });
  }
  if (scanPoints.length) scanPoints[scanPoints.length - 1]!.kind = "latest";
  const dest = s.ship_to_city ? findPlace(s.ship_to_city) : undefined;
  if (dest && s.current_status !== "DELIVERED") scanPoints.push({ lat: dest.lat, lng: dest.lng, label: `Destination: ${dest.city}`, kind: "destination" });

  const trackingUrl = `${appUrl()}/track/${s.public_token}`;
  const courierChoice = couriers.find((c) => c.id === s.courier_id);
  const rtoStatus = s.current_status === "RTO_INITIATED" || s.current_status === "RTO_DELIVERED";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/shipments" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="size-4" aria-hidden /> Shipments
        </Link>
        {typeof notice === "string" && notice ? <p className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900">{s.awb ?? "No AWB yet"}</h1>
              <StatusBadge status={s.current_status} />
              {s.is_delayed && s.current_status !== "DELAYED" ? <StatusBadge status="DELAYED" /> : null}
              {s.is_test ? (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900" title="Booked in test mode: no real booking with the courier.">
                  TEST
                </span>
              ) : s.is_demo ? (
                <span className="rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-xs text-slate-500" title="Sample data: tracking isn't fetched from the courier.">
                  Demo data
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {s.courier?.name ?? "No courier"} · Order {s.order_no}
              {s.invoice_no ? ` · Invoice ${s.invoice_no}` : ""}
              {s.booked_via_api ? " · booked via courier API" : ""}
              {s.aggregator_courier_id && s.aggregator_courier_id !== s.courier_id ? ` · booked via ${aggregatorName ?? "aggregator"}${s.aggregator_ref ? ` (order ${s.aggregator_ref})` : ""}` : ""}
              {s.carrier_name && s.carrier_name.toLowerCase() !== (s.courier?.name ?? "").toLowerCase() ? ` · carried by ${s.carrier_name}` : ""}
              {SOURCE_TEXT[s.source] ? ` · ${SOURCE_TEXT[s.source]}` : ""}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            {s.awb && s.courier && can(user.role, "tracking.refresh") ? <RefreshTrackingButton shipmentId={s.id} /> : null}
            <ShipmentActions
              id={s.id}
              awb={s.awb}
              canWrite={canWrite}
              canBook={Boolean(courierChoice?.canBook)}
              cancellable={!FINAL.has(s.current_status) && s.current_status !== "RTO_INITIATED"}
              trackingUrl={trackingUrl}
              hasCourierLabel={Boolean(s.label_path)}
            />
          </div>
        </div>
      </div>

      {s.booked_at ? (
        <Card title="Booking">
          <div className="grid gap-4 lg:grid-cols-[1fr_auto]">
            <DefinitionList
              items={[
                ["Booked", `${formatDateTime(s.booked_at, tz)}${s.is_test ? " (test mode: not a real booking)" : ""}`],
                ["Price quoted", s.booking_price !== null ? `${formatMoney(s.booking_price, "INR")}${(s.booking_quote as { source?: string } | null)?.source === "rate_card" ? " (rate-card estimate)" : ""} · ${(s.booking_quote as { service?: string } | null)?.service ?? ""}` : null],
                ["Pickup from", pickupName],
                ["Boxes", s.boxes > 1 ? String(s.boxes) : null],
                ["Fragile", s.is_fragile ? "Yes" : null],
                ["Pickup", s.pickup_status ? `${s.pickup_status.toLowerCase()}${s.pickup_scheduled_at ? ` for ${formatDateTime(s.pickup_scheduled_at, tz)}` : ""}${s.pickup_ref ? ` · ref ${s.pickup_ref}` : ""}` : "Not scheduled"],
                ["Manifest", s.manifest_ref],
              ]}
            />
            <BookingActions id={s.id} canBook={canWrite} pickupStatus={s.pickup_status} manifestRef={s.manifest_ref} cancelled={s.current_status === "CANCELLED"} />
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ["Dispatched", formatDate(s.dispatched_at, tz), null],
          ["Expected delivery (EDD)", s.edd ? formatDate(s.edd, "UTC") : "—", null],
          ["Delivered", s.delivered_at ? formatDateTime(s.delivered_at, tz) : "—", null],
          ["EDD vs actual", eddVsActual?.text ?? "—", eddVsActual?.tone ?? null],
          ["Days in transit", transitDays === null ? "—" : `${transitDays} day${transitDays === 1 ? "" : "s"}`, null],
        ].map(([label, value, tone]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500">{label}</p>
            <p className={clsx("mt-1 text-sm font-semibold text-slate-900", tone)}>{value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-6">
          {scanPoints.length ? (
            <Card title="Route">
              <RouteMap points={scanPoints} />
              <p className="mt-2 text-xs text-slate-500">Scans plotted where the courier reports a location the app recognises. Dashed line: remaining way to the destination.</p>
            </Card>
          ) : null}
          <Card
            title="Tracking history"
            actions={
              unmapped ? (
                <span className="text-xs text-amber-700" title="Courier statuses the app doesn't recognise yet">
                  {unmapped} unknown status{unmapped === 1 ? "" : "es"}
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

          <Card title="Activity">
            {activity && activity.length ? (
              <ul className="space-y-2 text-sm">
                {activity.map((a) => {
                  const changes = a.action === "update" ? auditChanges(a.before, a.after, 4) : [];
                  return (
                    <li key={a.id} className="border-b border-slate-100 pb-2 last:border-0">
                      <p className="text-slate-800">
                        <strong>{a.actor_id ? (names.get(a.actor_id) ?? "Former user") : "System"}</strong> {describeAction(a.action, a.entity).toLowerCase()}
                        <span className="text-xs text-slate-500"> · {formatDateTime(a.created_at, tz)}</span>
                      </p>
                      {changes.length ? (
                        <p className="text-xs text-slate-500">
                          {changes.map((c) => `${c.field.replace(/_/g, " ")}: ${c.from} → ${c.to}`).join(" · ")}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">{can(user.role, "audit.read") ? "No changes recorded yet." : "The activity log is visible to admins and management."}</p>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Customer">
            <DefinitionList
              items={[
                ["Name", s.ship_to_name],
                ["Company", s.customer?.company ?? null],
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
                        SKU{" "}
                        <Link href={`/trace?q=${encodeURIComponent(item.sku)}`} className="text-brand hover:underline">
                          {item.sku}
                        </Link>
                        {item.batch_no ? (
                          <>
                            {" · Batch "}
                            <Link href={`/trace?q=${encodeURIComponent(item.batch_no)}`} className="text-brand hover:underline">
                              {item.batch_no}
                            </Link>
                          </>
                        ) : null}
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

          {s.payment_type === "COD" || cod ? (
            <Card title="Cash on delivery">
              <DefinitionList
                items={[
                  ["Amount", formatMoney(cod?.amount ?? s.cod_amount, s.currency)],
                  ["Status", cod ? { PENDING: "Pending", COLLECTED: "Collected by courier", REMITTED: "Remitted", DISPUTED: "Disputed" }[cod.status] : "Pending"],
                  ["Collected", cod?.collected_at ? formatDateTime(cod.collected_at, tz) : null],
                  [
                    "Expected remittance",
                    cod?.status === "COLLECTED" && cod.expected_remittance_on ? (
                      <span className={cod.expected_remittance_on < istToday() ? "font-medium text-red-700" : undefined}>
                        {formatDate(`${cod.expected_remittance_on}T12:00:00+05:30`, tz)}
                        {cod.expected_remittance_on < istToday() ? " · overdue" : ""}
                      </span>
                    ) : null,
                  ],
                  ["Remitted", cod?.remitted_at ? `${formatDate(cod.remitted_at, tz)}${cod.remitted_amount !== null ? ` · ${formatMoney(cod.remitted_amount, s.currency)}` : ""}` : null],
                  [
                    "Remittance",
                    cod?.remittance_id ? (
                      <Link href={`/cod-remittance/${cod.remittance_id}`} className="text-brand-700 hover:underline">
                        {cod.remittance_ref ?? "View"}
                      </Link>
                    ) : (cod?.remittance_ref ?? null),
                  ],
                  ["UTR", cod?.utr ?? null],
                  ["Notes", cod?.notes ?? null],
                ]}
              />
              <CodPanel shipmentId={s.id} record={cod} canEdit={can(user.role, "cod.reconcile")} />
            </Card>
          ) : null}

          {rtoStatus || rto ? (
            <Card title="Return to origin (RTO)">
              {rto ? (
                <DefinitionList
                  items={[
                    ["Reason", RTO_REASONS.find(([v]) => v === rto.reason_code)?.[1] ?? rto.reason_code],
                    ["Details", rto.reason],
                    ["Status", { INITIATED: "Initiated", IN_TRANSIT: "Returning", RECEIVED: "Received", CLOSED: "Closed" }[rto.status]],
                    ["Received", rto.received_at ? formatDateTime(rto.received_at, tz) : null],
                    ["Condition", rto.condition],
                    ["Notes", rto.notes],
                  ]}
                />
              ) : (
                <p className="text-sm text-slate-600">The courier is returning this shipment. Record the reason and track its return here.</p>
              )}
              <RtoPanel shipmentId={s.id} record={rto} canEdit={canWrite} />
            </Card>
          ) : null}

          {s.current_status === "DELIVERED" || pod ? (
            <Card title="Proof of delivery">
              {pod ? (
                <>
                  <DefinitionList
                    items={[
                      ["Received by", pod.receiver_name ? `${pod.receiver_name}${pod.relation ? ` (${pod.relation})` : ""}` : null],
                      ["OTP verified", pod.otp_verified === null ? null : pod.otp_verified ? "Yes" : "No"],
                      ["Delivered", pod.delivered_at ? formatDateTime(pod.delivered_at, tz) : null],
                    ]}
                  />
                  <div className="mt-3 flex flex-wrap gap-3">
                    {podUrls[0] ? (
                      <a href={podUrls[0]} target="_blank" rel="noopener" className="block">
                        {/* eslint-disable-next-line @next/next/no-img-element -- signed Storage URL */}
                        <img src={podUrls[0]} alt="Signature" className="h-20 rounded border border-slate-200 bg-white" />
                        <span className="text-xs text-slate-500">Signature</span>
                      </a>
                    ) : null}
                    {podUrls[1] ? (
                      <a href={podUrls[1]} target="_blank" rel="noopener" className="block">
                        {/* eslint-disable-next-line @next/next/no-img-element -- signed Storage URL */}
                        <img src={podUrls[1]} alt="Delivery photo" className="h-20 rounded border border-slate-200 object-cover" />
                        <span className="text-xs text-slate-500">Photo</span>
                      </a>
                    ) : null}
                  </div>
                </>
              ) : (
                <p className="text-sm text-slate-500">No proof of delivery recorded yet.</p>
              )}
              {canWrite ? <PodForm shipmentId={s.id} receiver={pod?.receiver_name ?? null} relation={pod?.relation ?? null} otp={pod?.otp_verified ?? null} /> : null}
            </Card>
          ) : null}

          <Card title={`Exceptions (${s.exceptions.filter((e) => e.status !== "RESOLVED").length} open)`}>
            {s.exceptions.length ? (
              <ul className="mb-3 space-y-2 text-sm">
                {s.exceptions.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-2">
                    <Link href={`/exceptions?id=${e.id}`} className="text-brand hover:underline">
                      {TYPE_LABELS[e.type as ExceptionType] ?? e.type}
                    </Link>
                    <span className={clsx("rounded-full px-2 py-0.5 text-xs", e.status === "RESOLVED" ? "bg-slate-100 text-slate-600" : "bg-red-50 text-red-700")}>
                      {e.status === "RESOLVED" ? "Resolved" : e.status === "IN_PROGRESS" ? "In progress" : "Open"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mb-3 text-sm text-slate-500">No exceptions for this shipment.</p>
            )}
            {can(user.role, "exceptions.work") ? <ReportException shipmentId={s.id} /> : null}
          </Card>

          <Card title="Internal notes">
            <NotesPanel
              shipmentId={s.id}
              canWrite={can(user.role, "exceptions.work")}
              notes={s.notes.map((n) => ({ id: n.id, body: n.body, author: n.author_id ? (names.get(n.author_id) ?? "Former user") : "System", when: formatDateTime(n.created_at, tz), mine: n.author_id === user.id || user.role === "admin" }))}
            />
          </Card>
        </div>
      </div>
    </div>
  );
}
