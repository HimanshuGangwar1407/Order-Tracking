import type { Metadata } from "next";
import clsx from "clsx";
import { CheckCircle2, Clock, Mail, MapPin, Package, Phone, Truck } from "lucide-react";
import { BrandMark } from "@/components/brand";
import { StatusBadge } from "@/components/ui";
import { STATUS_META, TONE_CLASSES } from "@/lib/status";
import { getPublicBranding, getSystemSettings } from "@/server/settings";
import { getPublicTracking } from "@/server/public/tracking";
import { TrackAnother } from "./track-another";

export const metadata: Metadata = { title: "Track your shipment", robots: { index: false, follow: false } };

const STEPS = [
  { label: "Booked", statuses: ["CREATED", "PICKUP_SCHEDULED"] },
  { label: "Picked up", statuses: ["PICKED_UP"] },
  { label: "In transit", statuses: ["IN_TRANSIT", "AT_HUB", "DELAYED", "ON_HOLD"] },
  { label: "Out for delivery", statuses: ["OUT_FOR_DELIVERY", "DELIVERY_FAILED"] },
  { label: "Delivered", statuses: ["DELIVERED"] },
];

function fmt(iso: string, tz: string, withTime = true) {
  return new Intl.DateTimeFormat("en-IN", { timeZone: tz, day: "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(new Date(iso));
}

export default async function PublicTrackingPage({ params }: PageProps<"/track/[id]">) {
  const { id } = await params;
  const [brand, settings, t] = await Promise.all([getPublicBranding(), getSystemSettings(), getPublicTracking(id)]);
  const tz = settings.timezone;
  const step = t ? STEPS.findIndex((s) => s.statuses.includes(t.status)) : -1;
  const returning = t && ["RTO_INITIATED", "RTO_DELIVERED"].includes(t.status);
  const problem = t && ["LOST", "DAMAGED", "CANCELLED"].includes(t.status);

  return (
    <main className="min-h-screen bg-slate-50" style={{ "--brand": brand.brandColor } as React.CSSProperties}>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-4">
          <BrandMark name={brand.companyName} logoUrl={brand.logoUrl} />
          <div>
            <p className="font-semibold text-slate-900">{brand.companyName}</p>
            <p className="text-xs text-slate-500">Shipment tracking</p>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        {!t ? (
          <section className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
            <Package className="mx-auto size-10 text-slate-300" aria-hidden />
            <h1 className="mt-3 text-lg font-semibold text-slate-900">We couldn&apos;t find this shipment</h1>
            <p className="mt-1 text-sm text-slate-600">Check the tracking number in your confirmation message and try again.</p>
            <div className="mx-auto mt-4 max-w-sm">
              <TrackAnother />
            </div>
          </section>
        ) : (
          <>
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Tracking number</p>
                  <h1 className="font-mono text-xl font-semibold text-slate-900">{t.awb ?? t.orderNo}</h1>
                  <p className="mt-1 text-sm text-slate-600">
                    Order {t.orderNo}
                    {t.courier ? ` · shipped with ${t.courier}` : ""}
                  </p>
                </div>
                <StatusBadge status={t.status} />
              </div>

              <div className="mt-5 grid gap-3 sm:grid-cols-3">
                <div className="flex items-start gap-2">
                  {t.deliveredAt ? <CheckCircle2 className="mt-0.5 size-4 text-green-600" aria-hidden /> : <Clock className="mt-0.5 size-4 text-slate-400" aria-hidden />}
                  <div>
                    <p className="text-xs text-slate-500">{t.deliveredAt ? "Delivered" : "Expected delivery"}</p>
                    <p className="text-sm font-medium text-slate-900">
                      {t.deliveredAt ? fmt(t.deliveredAt, tz) : t.edd ? fmt(`${t.edd}T12:00:00+05:30`, tz, false) : "To be confirmed"}
                    </p>
                    {t.isDelayed && !t.deliveredAt ? <p className="text-xs text-amber-700">Running late: we&apos;re on it</p> : null}
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <Truck className="mt-0.5 size-4 text-slate-400" aria-hidden />
                  <div>
                    <p className="text-xs text-slate-500">Latest update</p>
                    <p className="text-sm font-medium text-slate-900">{fmt(t.statusAt, tz)}</p>
                  </div>
                </div>
                {t.destination ? (
                  <div className="flex items-start gap-2">
                    <MapPin className="mt-0.5 size-4 text-slate-400" aria-hidden />
                    <div>
                      <p className="text-xs text-slate-500">Delivering to</p>
                      <p className="text-sm font-medium text-slate-900">{t.destination}</p>
                    </div>
                  </div>
                ) : null}
              </div>

              {!returning && !problem ? (
                <ol className="mt-6 grid grid-cols-5 gap-1" aria-label="Progress">
                  {STEPS.map((s, i) => (
                    <li key={s.label} className="text-center">
                      <div className={clsx("h-1.5 rounded-full", i <= step ? "bg-brand" : "bg-slate-200")} />
                      <p className={clsx("mt-1.5 text-[11px] leading-tight sm:text-xs", i <= step ? "font-medium text-slate-900" : "text-slate-400")}>{s.label}</p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-5 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  {returning ? "This shipment is being returned to us. Please contact us if you still want it delivered." : `This shipment is marked as ${STATUS_META[t.status].label.toLowerCase()}. Please contact us.`}
                </p>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="mb-4 text-sm font-semibold text-slate-900">Shipment history</h2>
              {t.events.length ? (
                <ol className="relative ml-1.5 border-l border-slate-200">
                  {t.events.map((e, i) => (
                    <li key={i} className="relative pb-5 pl-5 last:pb-0">
                      <span className={clsx("absolute -left-[5px] top-1.5 size-2.5 rounded-full ring-4 ring-white", e.status ? TONE_CLASSES[STATUS_META[e.status].tone].dot : "bg-slate-300")} aria-hidden />
                      <p className="text-sm font-medium text-slate-900">{e.status ? STATUS_META[e.status].label : e.text}</p>
                      <p className="text-sm text-slate-600">{e.text}</p>
                      <p className="text-xs text-slate-500">
                        {fmt(e.at, tz)}
                        {e.place ? ` · ${e.place}` : ""}
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-slate-500">Your order has been booked. Updates appear here as soon as the courier scans it.</p>
              )}
            </section>
          </>
        )}

        {brand.supportEmail || brand.companyPhone ? (
          <section className="rounded-xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
            <h2 className="font-semibold text-slate-900">Need help?</h2>
            <div className="mt-2 flex flex-wrap gap-4 text-slate-700">
              {brand.supportEmail ? (
                <a href={`mailto:${brand.supportEmail}`} className="inline-flex items-center gap-1.5 hover:text-brand">
                  <Mail className="size-4" aria-hidden /> {brand.supportEmail}
                </a>
              ) : null}
              {brand.companyPhone ? (
                <a href={`tel:${brand.companyPhone.replace(/\s+/g, "")}`} className="inline-flex items-center gap-1.5 hover:text-brand">
                  <Phone className="size-4" aria-hidden /> {brand.companyPhone}
                </a>
              ) : null}
            </div>
          </section>
        ) : null}

        {t ? (
          <div className="mx-auto max-w-sm">
            <TrackAnother />
          </div>
        ) : null}
        <p className="text-center text-xs text-slate-400">
          {brand.companyName}
          {brand.companyWebsite ? (
            <>
              {" · "}
              <a href={brand.companyWebsite} className="hover:text-slate-600">
                {brand.companyWebsite.replace(/^https?:\/\//, "")}
              </a>
            </>
          ) : null}
        </p>
      </div>
    </main>
  );
}
