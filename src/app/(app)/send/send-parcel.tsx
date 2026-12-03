"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import clsx from "clsx";
import { buttonClasses, inputClasses } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import type { CourierOutcome, QuoteRow } from "@/server/shipping/rank";
import { bookAction, getRatesAction, lookupPinAction, schedulePickupAction } from "./actions";

export interface AddressOption {
  id: string;
  name: string;
  city: string;
  postal_code: string;
  is_default: boolean;
}
export interface ProductOption {
  sku: string;
  name: string;
  unit_value: number | null;
}
export interface ReceiverOption {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  address1: string;
  address2: string | null;
  city: string;
  state: string | null;
  postal_code: string;
}

export interface BoxPreset {
  id: string;
  name: string;
  length: number;
  width: number;
  height: number;
}

/** A Shopify order to ship (Shopify Orders → Ship this order). Every field stays editable. */
export interface ParcelPrefill {
  shopifyOrderId: string;
  orderName: string;
  state: "cancelled" | "shipped" | "unshipped";
  receiver: { name: string; phone: string; email: string; address1: string; address2: string; city: string; state: string; postal_code: string };
  items: { sku: string; name: string; qty: number; unitValue: number }[];
  deadKg: number | null;
  paymentType: "PREPAID" | "COD";
  codAmount: number | null;
  declaredValue: number;
  orderNo: string;
}

interface Item {
  sku: string;
  name: string;
  batch_no: string;
  qty: string;
  unit_value: string;
}

const inr = (n: number) => formatMoney(n, "INR");
const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
const LAST_COURIER = "send:last-courier";
const DIVISOR = 5000;

function readLast(): string | null {
  try {
    return window.localStorage.getItem(LAST_COURIER);
  } catch {
    return null;
  }
}

export function SendParcel({ addresses, products, receivers, boxes: presets = [], prefill = null, canBook }: { addresses: AddressOption[]; products: ProductOption[]; receivers: ReceiverOption[]; boxes?: BoxPreset[]; prefill?: ParcelPrefill | null; canBook: boolean }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [pickup, setPickup] = useState(addresses.find((a) => a.is_default)?.id ?? addresses[0]?.id ?? "");
  const [r, setR] = useState(prefill?.receiver ?? { name: "", phone: "", email: "", address1: "", address2: "", city: "", state: "", postal_code: "" });
  const [items, setItems] = useState<Item[]>(
    prefill?.items.length ? prefill.items.map((i) => ({ sku: i.sku, name: i.name, batch_no: "", qty: String(i.qty), unit_value: String(i.unitValue) })) : [{ sku: "", name: "", batch_no: "", qty: "1", unit_value: "" }],
  );
  const [pkg, setPkg] = useState({ dead_kg: prefill?.deadKg ? String(prefill.deadKg) : "", length_cm: "", width_cm: "", height_cm: "", boxes: "1" });
  const [preset, setPreset] = useState("");
  const [pay, setPay] = useState<{ payment_type: "PREPAID" | "COD"; cod_amount: string; declared_value: string; invoice_no: string; order_no: string }>(
    prefill
      ? { payment_type: prefill.paymentType, cod_amount: prefill.codAmount ? String(prefill.codAmount) : "", declared_value: String(prefill.declaredValue), invoice_no: "", order_no: prefill.orderNo }
      : { payment_type: "PREPAID", cod_amount: "", declared_value: "", invoice_no: "", order_no: "" },
  );
  const [opt, setOpt] = useState({ fragile: false, category: "", gst_amount: "", save_receiver: !prefill });
  const [error, setError] = useState<string | null>(null);
  const [rates, setRates] = useState<{ rows: QuoteRow[]; couriers: CourierOutcome[]; chargeableKg: number; fetchedAt?: string; cached?: boolean } | null>(null);
  const [sortBy, setSortBy] = useState<"price" | "speed">("price");
  const [chosen, setChosen] = useState<QuoteRow | null>(null);
  const [booked, setBooked] = useState<Awaited<ReturnType<typeof bookAction>> | null>(null);
  const [lastCourier, setLastCourier] = useState<string | null>(null);
  const [loading, start] = useTransition();

  const itemsValue = items.reduce((n, i) => n + (Number(i.qty) || 0) * (Number(i.unit_value) || 0), 0);
  const declared = pay.declared_value === "" ? itemsValue : Number(pay.declared_value);
  const dims = [pkg.length_cm, pkg.width_cm, pkg.height_cm].map((v) => Number(v) || 0);
  const boxes = Math.max(1, Number(pkg.boxes) || 1);
  const volumetric = dims.every((d) => d > 0) ? Math.round(((dims[0]! * dims[1]! * dims[2]!) / DIVISOR) * boxes * 100) / 100 : 0;
  const chargeable = Math.max(Number(pkg.dead_kg) || 0, volumetric);

  const parcel = () => ({
    pickup_address_id: pickup,
    receiver: { ...r, country: "IN" },
    items: items.filter((i) => i.sku || i.name).map((i) => ({ sku: i.sku || i.name, name: i.name || i.sku, batch_no: i.batch_no, qty: Number(i.qty) || 1, unit_value: Number(i.unit_value) || 0 })),
    dead_kg: Number(pkg.dead_kg),
    length_cm: num(pkg.length_cm),
    width_cm: num(pkg.width_cm),
    height_cm: num(pkg.height_cm),
    boxes,
    payment_type: pay.payment_type,
    cod_amount: pay.payment_type === "COD" ? Number(pay.cod_amount) : undefined,
    declared_value: declared,
    invoice_no: pay.invoice_no,
    order_no: pay.order_no,
    fragile: opt.fragile,
    category: opt.category,
    gst_amount: Number(opt.gst_amount) || 0,
    save_receiver: opt.save_receiver,
    shopify_order_id: prefill?.shopifyOrderId,
  });

  const getRates = (refresh = false) =>
    start(async () => {
      setError(null);
      if (!r.name || !r.phone || !r.address1 || !r.city) return setError("Fill in the receiver's name, phone, address and city.");
      if (!items.some((i) => i.sku || i.name)) return setError("Add at least one product.");
      const res = await getRatesAction({ pickup_address_id: pickup, dest_pin: r.postal_code, dead_kg: pkg.dead_kg, length_cm: pkg.length_cm || undefined, width_cm: pkg.width_cm || undefined, height_cm: pkg.height_cm || undefined, boxes, payment_type: pay.payment_type, cod_amount: pay.cod_amount || undefined, declared_value: declared, refresh });
      if (!res.ok || !res.result) return setError(res.message ?? "Getting rates failed.");
      setRates(res.result);
      setLastCourier(readLast());
      setStep(2);
    });

  const lookup = (pin: string) => {
    if (!/^\d{6}$/.test(pin)) return;
    start(async () => {
      const res = await lookupPinAction(pin);
      setR((cur) => (cur.postal_code === pin ? { ...cur, city: cur.city || res.city || "", state: cur.state || res.state || "" } : cur));
    });
  };

  const book = () =>
    start(async () => {
      if (!chosen) return;
      const res = await bookAction(parcel(), chosen, rates ? Math.min(...rates.rows.map((q) => q.amount)) : null);
      if (res.ok) {
        try {
          window.localStorage.setItem(LAST_COURIER, chosen.key);
        } catch {
          /* private mode */
        }
        setBooked(res);
        setStep(3);
      } else setError(res.message);
      setChosen(null);
    });

  const sorted = useMemo(() => {
    if (!rates) return [];
    const days = (q: QuoteRow) => q.maxDays ?? Number.POSITIVE_INFINITY;
    return [...rates.rows].sort((a, b) => (sortBy === "price" ? a.amount - b.amount || days(a) - days(b) : days(a) - days(b) || a.amount - b.amount));
  }, [rates, sortBy]);

  if (!addresses.length) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        Add a pickup address first (where couriers collect the parcel): <Link href="/settings/pickup-addresses" className="font-medium underline">Settings → Pickup addresses</Link>.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <ol className="flex gap-2 text-sm">
        {["Parcel details", "Compare rates", "Booked"].map((label, i) => (
          <li key={label} className={clsx("rounded-full px-3 py-1", step === i + 1 ? "bg-brand text-white" : step > i + 1 ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-500")}>
            {i + 1}. {label}
          </li>
        ))}
      </ol>
      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {prefill && step !== 3 ? (
        <div className={clsx("rounded-lg px-3 py-2 text-sm", prefill.state === "unshipped" ? "bg-brand-50 text-brand-700" : "bg-amber-50 text-amber-900")}>
          Shipping Shopify order <strong>{prefill.orderName}</strong>
          {prefill.state === "shipped" ? " · this order is already shipped or booked" : prefill.state === "cancelled" ? " · this order is cancelled in Shopify" : ""}. Details are filled in from Shopify; change anything you need. After booking, the tracking number is sent to Shopify and the customer is notified.{" "}
          <Link href="/shopify-orders" className="underline">
            Back to Shopify Orders
          </Link>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="space-y-5">
          <Section title="Pickup">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">Pickup address</span>
              <select value={pickup} onChange={(e) => setPickup(e.target.value)} className={inputClasses} aria-label="Pickup address">
                {addresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.city} {a.postal_code}){a.is_default ? " · default" : ""}
                  </option>
                ))}
              </select>
            </label>
          </Section>

          <Section title="Receiver">
            {receivers.length ? (
              <label className="mb-3 block text-sm">
                <span className="mb-1 block text-slate-600">Saved receivers</span>
                <select
                  defaultValue=""
                  aria-label="Saved receivers"
                  onChange={(e) => {
                    const x = receivers.find((v) => v.id === e.target.value);
                    if (x) setR({ name: x.name, phone: x.phone, email: x.email ?? "", address1: x.address1, address2: x.address2 ?? "", city: x.city, state: x.state ?? "", postal_code: x.postal_code });
                  }}
                  className={inputClasses}
                >
                  <option value="">Choose a saved receiver…</option>
                  {receivers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} · {x.city} {x.postal_code}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Name" value={r.name} onChange={(v) => setR({ ...r, name: v })} required />
              <Input label="Phone" value={r.phone} onChange={(v) => setR({ ...r, phone: v })} inputMode="tel" required />
              <Input label="Email" value={r.email} onChange={(v) => setR({ ...r, email: v })} type="email" />
              <Input
                label="PIN code"
                value={r.postal_code}
                onChange={(v) => {
                  const pin = v.replace(/\D/g, "").slice(0, 6);
                  setR({ ...r, postal_code: pin });
                  if (pin.length === 6) lookup(pin);
                }}
                inputMode="numeric"
                hint="City and state fill in from the PIN"
                required
              />
              <Input label="Address" value={r.address1} onChange={(v) => setR({ ...r, address1: v })} className="sm:col-span-2" required />
              <Input label="Address line 2" value={r.address2} onChange={(v) => setR({ ...r, address2: v })} className="sm:col-span-2" />
              <Input label="City" value={r.city} onChange={(v) => setR({ ...r, city: v })} required />
              <Input label="State" value={r.state} onChange={(v) => setR({ ...r, state: v })} />
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={opt.save_receiver} onChange={(e) => setOpt({ ...opt, save_receiver: e.target.checked })} className="size-4 accent-brand" /> Save this receiver for next time
            </label>
          </Section>

          <Section title="Products">
            <datalist id="send-products">
              {products.map((p) => (
                <option key={p.sku} value={p.sku}>
                  {p.name}
                </option>
              ))}
            </datalist>
            <div className="space-y-2">
              {items.map((it, idx) => (
                <div key={idx} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_2fr_1fr_5rem_7rem_auto] sm:items-end">
                  <Input
                    label="SKU"
                    value={it.sku}
                    list="send-products"
                    onChange={(v) => {
                      const p = products.find((x) => x.sku === v);
                      setItems(items.map((x, j) => (j === idx ? { ...x, sku: v, name: p && !x.name ? p.name : x.name, unit_value: p?.unit_value != null && !x.unit_value ? String(p.unit_value) : x.unit_value } : x)));
                    }}
                  />
                  <Input label="Product name" value={it.name} onChange={(v) => setItems(items.map((x, j) => (j === idx ? { ...x, name: v } : x)))} />
                  <Input label="Batch no." value={it.batch_no} onChange={(v) => setItems(items.map((x, j) => (j === idx ? { ...x, batch_no: v } : x)))} />
                  <Input label="Qty" value={it.qty} onChange={(v) => setItems(items.map((x, j) => (j === idx ? { ...x, qty: v.replace(/\D/g, "") } : x)))} inputMode="numeric" />
                  <Input label="Unit value (₹)" value={it.unit_value} onChange={(v) => setItems(items.map((x, j) => (j === idx ? { ...x, unit_value: v } : x)))} inputMode="decimal" />
                  <button type="button" className="pb-2 text-xs text-red-600 hover:underline disabled:opacity-40" disabled={items.length === 1} onClick={() => setItems(items.filter((_, j) => j !== idx))}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
            <button type="button" className="mt-2 text-sm text-brand hover:underline" onClick={() => setItems([...items, { sku: "", name: "", batch_no: "", qty: "1", unit_value: "" }])}>
              + Add product
            </button>
          </Section>

          <Section title="Package">
            {presets.length ? (
              <label className="mb-3 block text-sm sm:max-w-xs">
                <span className="mb-1 block font-medium text-slate-700">Box</span>
                <select
                  value={preset}
                  aria-label="Box preset"
                  onChange={(e) => {
                    setPreset(e.target.value);
                    const b = presets.find((x) => x.id === e.target.value);
                    if (b) setPkg({ ...pkg, length_cm: String(b.length), width_cm: String(b.width), height_cm: String(b.height) });
                  }}
                  className={inputClasses}
                >
                  <option value="">Custom size</option>
                  {presets.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.length} × {b.width} × {b.height} cm)
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {prefill && prefill.deadKg === null ? <p className="mb-2 text-xs text-amber-800">The Shopify products have no weight: enter the dead weight.</p> : null}
            <div className="grid gap-3 sm:grid-cols-5">
              <Input label="Dead weight (kg)" value={pkg.dead_kg} onChange={(v) => setPkg({ ...pkg, dead_kg: v })} inputMode="decimal" required />
              <Input label="Length (cm)" value={pkg.length_cm} onChange={(v) => (setPreset(""), setPkg({ ...pkg, length_cm: v }))} inputMode="decimal" />
              <Input label="Width (cm)" value={pkg.width_cm} onChange={(v) => (setPreset(""), setPkg({ ...pkg, width_cm: v }))} inputMode="decimal" />
              <Input label="Height (cm)" value={pkg.height_cm} onChange={(v) => (setPreset(""), setPkg({ ...pkg, height_cm: v }))} inputMode="decimal" />
              <Input label="Boxes" value={pkg.boxes} onChange={(v) => setPkg({ ...pkg, boxes: v.replace(/\D/g, "") })} inputMode="numeric" />
            </div>
            <p className="mt-2 text-sm text-slate-600">
              Volumetric weight <strong>{volumetric ? `${volumetric} kg` : "—"}</strong> (L × W × H ÷ {DIVISOR}
              {boxes > 1 ? ` × ${boxes} boxes` : ""}) · Chargeable weight <strong>{chargeable ? `${chargeable} kg` : "—"}</strong> (the higher of the two)
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Input label="Category of goods" value={opt.category} onChange={(v) => setOpt({ ...opt, category: v })} hint="Needed by Ekart" />
              <Input label="GST amount (₹)" value={opt.gst_amount} onChange={(v) => setOpt({ ...opt, gst_amount: v })} inputMode="decimal" hint="Tax in the invoice value (Ekart)" />
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" checked={opt.fragile} onChange={(e) => setOpt({ ...opt, fragile: e.target.checked })} className="size-4 accent-brand" /> Fragile
              </label>
            </div>
            <p className="mt-2 text-xs text-slate-500">Insurance: none of the three couriers documents an insurance option in its booking API, so it isn&apos;t offered here.</p>
          </Section>

          <Section title="Payment">
            <div className="grid gap-3 sm:grid-cols-5">
              <label className="text-sm">
                <span className="mb-1 block font-medium text-slate-700">Payment</span>
                <select value={pay.payment_type} onChange={(e) => setPay({ ...pay, payment_type: e.target.value as "PREPAID" | "COD" })} className={inputClasses} aria-label="Payment">
                  <option value="PREPAID">Prepaid</option>
                  <option value="COD">Cash on delivery</option>
                </select>
              </label>
              {pay.payment_type === "COD" ? <Input label="COD amount (₹)" value={pay.cod_amount} onChange={(v) => setPay({ ...pay, cod_amount: v })} inputMode="decimal" required /> : null}
              <Input label="Declared value (₹)" value={pay.declared_value} placeholder={itemsValue ? String(itemsValue) : ""} onChange={(v) => setPay({ ...pay, declared_value: v })} inputMode="decimal" hint={pay.declared_value ? undefined : "Defaults to the products' value"} />
              <Input label="Invoice no." value={pay.invoice_no} onChange={(v) => setPay({ ...pay, invoice_no: v })} />
              <Input label="Order no." value={pay.order_no} onChange={(v) => setPay({ ...pay, order_no: v })} hint="Generated if empty" />
            </div>
          </Section>

          <button type="button" disabled={loading} onClick={() => getRates()} className={buttonClasses.primary}>
            {loading ? "Getting live rates…" : "Compare rates"}
          </button>
        </div>
      ) : null}

      {step === 2 && rates ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-700">
              {rates.rows.length} option{rates.rows.length === 1 ? "" : "s"} for {r.city} {r.postal_code} · chargeable {rates.chargeableKg} kg · {pay.payment_type === "COD" ? `COD ${inr(Number(pay.cod_amount) || 0)}` : "Prepaid"}
            </p>
            <div className="flex items-center gap-2 text-sm">
              <span className="text-slate-500">Sort by</span>
              {(["price", "speed"] as const).map((s) => (
                <button key={s} type="button" onClick={() => setSortBy(s)} className={clsx("rounded-md px-2 py-1", sortBy === s ? "bg-brand-50 font-medium text-brand-700" : "text-slate-600 hover:bg-slate-100")}>
                  {s === "price" ? "Price" : "Speed"}
                </button>
              ))}
              <button type="button" onClick={() => setStep(1)} className="ml-2 text-brand hover:underline">
                Edit parcel
              </button>
            </div>
          </div>
          {rates.fetchedAt ? (
            <p className="text-xs text-slate-500">
              {rates.cached ? `Rates from ${minutesAgo(rates.fetchedAt)} (saved for 10 minutes to avoid asking the couriers again).` : "Live rates, just fetched."}{" "}
              <button type="button" disabled={loading} onClick={() => getRates(true)} className="text-brand hover:underline disabled:opacity-50">
                {loading ? "Refreshing…" : "Refresh rates"}
              </button>
            </p>
          ) : null}
          {sorted.length || rates.couriers.some((c) => c.status !== "ok") ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Courier / service</th>
                    <th className="px-3 py-2">Mode</th>
                    <th className="px-3 py-2 text-right">Total</th>
                    <th className="px-3 py-2">Breakdown</th>
                    <th className="px-3 py-2">Delivery</th>
                    <th className="px-3 py-2">Serviceable</th>
                    <th className="px-3 py-2">COD</th>
                    <th className="px-3 py-2">Pickup</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sorted.map((q) => (
                    <tr key={q.key} className={clsx(q.key === lastCourier && "bg-brand-50/40")}>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-900">
                          {q.courierName}
                          {q.service !== q.courierName ? <span className="font-normal text-slate-600"> · {q.service}</span> : null}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {q.badges.includes("cheapest") ? <Badge tone="green">Cheapest</Badge> : null}
                          {q.badges.includes("fastest") ? <Badge tone="blue">Fastest</Badge> : null}
                          <Badge tone={q.source === "live" ? "slate" : "amber"}>{q.source === "live" ? "Live" : "Estimated from rate card"}</Badge>
                          {q.key === lastCourier ? <Badge tone="slate">Last used</Badge> : null}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-xs">{q.mode ?? "—"}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {inr(q.amount)}
                        <div className="text-xs font-normal text-slate-500">{q.includesTax === true ? "incl. GST" : q.includesTax === false ? "excl. GST" : "GST not stated"}</div>
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-600">
                        {Object.entries(q.breakdown)
                          .filter(([, v]) => v)
                          .map(([k, v]) => `${k === "cod" ? "COD" : k === "tax" ? "GST" : k[0]!.toUpperCase() + k.slice(1)} ${inr(v as number)}`)
                          .join(" · ") || "—"}
                        {q.notes.length ? <div className="mt-0.5 text-slate-500">{q.notes.join(" · ")}</div> : null}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {q.maxDays !== null ? (
                          <>
                            {q.minDays !== null && q.minDays !== q.maxDays ? `${q.minDays}–${q.maxDays}` : q.maxDays} day{q.maxDays === 1 ? "" : "s"}
                            {q.eddDate ? <div className="text-slate-500">by {new Date(`${q.eddDate}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</div> : null}
                          </>
                        ) : (
                          <span className="text-slate-500">not given</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs text-green-700">Yes</td>
                      <td className="px-3 py-2 text-xs">{q.codAvailable === true ? "Yes" : q.codAvailable === false ? <span className="text-red-700">No</span> : "—"}</td>
                      <td className="px-3 py-2 text-xs">{q.pickupAvailable === true ? "Available" : q.pickupAvailable === false ? <span className="text-red-700">No pickup</span> : "—"}</td>
                      <td className="px-3 py-2 text-right">
                        {canBook ? (
                          <button type="button" onClick={() => setChosen(q)} className={clsx(buttonClasses.primary, "py-1.5")}>
                            Choose
                          </button>
                        ) : (
                          <span className="text-xs text-slate-500">View only</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {/* Couriers without a price: each on its own row, so one failing never hides the others. */}
                  {rates.couriers
                    .filter((c) => c.status !== "ok")
                    .map((c) => (
                      <tr key={`outcome-${c.courierId}`} className={c.status === "failed" ? "bg-amber-50/60" : "bg-slate-50/60"}>
                        <td className="px-3 py-2 font-medium text-slate-700">{c.courierName}</td>
                        <td className="px-3 py-2 text-xs text-slate-500">—</td>
                        <td className="px-3 py-2 text-right text-xs text-slate-500">{c.status === "failed" && /not available via API/i.test(c.message) ? "Rate not available via API" : "—"}</td>
                        <td colSpan={2} className={clsx("px-3 py-2 text-xs", c.status === "failed" ? "text-amber-900" : "text-slate-600")}>
                          {c.status === "not_serviceable" ? "Not serviceable: " : c.status === "not_configured" ? "Not configured: " : c.status === "failed" ? "Error: " : ""}
                          {c.message}
                        </td>
                        <td className="px-3 py-2 text-xs">{c.status === "not_serviceable" ? <span className="text-red-700">No</span> : "—"}</td>
                        <td colSpan={3} />
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {!sorted.length ? <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">No courier can take this parcel. Check the PIN code, weight and COD amount.</p> : null}
          {!canBook ? <p className="text-sm text-slate-500">Your role can compare rates but not book: ask an Admin or Dispatch user.</p> : null}
        </div>
      ) : null}

      {step === 3 && booked?.ok ? (
        <Success booked={booked} onAnother={() => { setStep(1); setRates(null); setBooked(null); setItems([{ sku: "", name: "", batch_no: "", qty: "1", unit_value: "" }]); setR({ name: "", phone: "", email: "", address1: "", address2: "", city: "", state: "", postal_code: "" }); }} />
      ) : null}

      {chosen ? (
        <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl">
            <h2 id="confirm-title" className="text-lg font-semibold text-slate-900">
              Book this shipment?
            </h2>
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">This is a real booking: {chosen.courierName} will charge your account.</p>
            <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
              <dt className="text-slate-500">Courier</dt>
              <dd className="font-medium">
                {chosen.courierName}
                {chosen.service !== chosen.courierName ? ` · ${chosen.service}` : ""}
              </dd>
              <dt className="text-slate-500">Price</dt>
              <dd className="font-medium">
                {inr(chosen.amount)} {chosen.source === "rate_card" ? "(estimate)" : ""}
              </dd>
              <dt className="text-slate-500">Delivery</dt>
              <dd>{chosen.maxDays !== null ? `${chosen.maxDays} days` : "not given"}</dd>
              <dt className="text-slate-500">To</dt>
              <dd>
                {r.name}, {r.city} {r.postal_code}
              </dd>
              <dt className="text-slate-500">Package</dt>
              <dd>
                {chargeable} kg chargeable{boxes > 1 ? `, ${boxes} boxes` : ""}
              </dd>
              <dt className="text-slate-500">Payment</dt>
              <dd>{pay.payment_type === "COD" ? `COD ${inr(Number(pay.cod_amount) || 0)}` : "Prepaid"} · value {inr(declared)}</dd>
            </dl>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={loading} onClick={() => setChosen(null)} className={buttonClasses.secondary}>
                Cancel
              </button>
              <button type="button" disabled={loading} onClick={book} className={buttonClasses.primary}>
                {loading ? "Booking…" : "Book shipment"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Success({ booked, onAnother }: { booked: Awaited<ReturnType<typeof bookAction>>; onAnother: () => void }) {
  const [when, setWhen] = useState(() => {
    const d = new Date(Date.now() + 86_400_000);
    return { date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d), time: "14:00", closeTime: "18:00" };
  });
  const [pending, start] = useTransition();
  const [pickup, setPickup] = useState<{ ok: boolean; message: string } | null>(null);
  const id = booked.shipmentId!;
  return (
    <div className="space-y-4 rounded-xl border border-green-200 bg-white p-5 shadow-sm">
      <p className="text-lg font-semibold text-green-800">Shipment booked</p>
      <p className="text-sm text-slate-700">
        AWB <strong className="font-mono text-base">{booked.awb}</strong>
      </p>
      {booked.warning ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{booked.warning}</p> : null}
      {booked.shopify ? <p className={clsx("rounded-lg px-3 py-2 text-sm", booked.shopify.ok ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-900")}>Shopify: {booked.shopify.message}</p> : null}
      <div className="flex flex-wrap gap-2">
        <a href={`/api/shipments/${id}/label?size=4x6`} target="_blank" rel="noreferrer" className={buttonClasses.secondary}>
          Label 4×6 (thermal)
        </a>
        <a href={`/api/shipments/${id}/label?size=a4`} target="_blank" rel="noreferrer" className={buttonClasses.secondary}>
          Label A4
        </a>
        <Link href={`/shipments/${id}`} className={buttonClasses.secondary}>
          View shipment &amp; tracking
        </Link>
        <button type="button" onClick={onAnother} className={buttonClasses.primary}>
          Send another parcel
        </button>
      </div>
      <form
        className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => setPickup(await schedulePickupAction([id], when)));
        }}
      >
        <span className="w-full font-medium text-slate-900">Schedule pickup</span>
        <label className="text-xs text-slate-500">
          Date
          <input type="date" value={when.date} onChange={(e) => setWhen({ ...when, date: e.target.value })} className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          Time
          <input type="time" value={when.time} onChange={(e) => setWhen({ ...when, time: e.target.value })} className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          Closes at
          <input type="time" value={when.closeTime} onChange={(e) => setWhen({ ...when, closeTime: e.target.value })} className={inputClasses} />
        </label>
        <button type="submit" disabled={pending} className={buttonClasses.primary}>
          {pending ? "Scheduling…" : "Schedule pickup"}
        </button>
        {pickup ? <p className={clsx("w-full rounded-lg px-3 py-2", pickup.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700")}>{pickup.message}</p> : null}
      </form>
    </div>
  );
}

function minutesAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 1 ? "less than a minute ago" : `${m} minute${m === 1 ? "" : "s"} ago`;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}

function Input({ label, value, onChange, hint, className, ...rest }: { label: string; value: string; onChange: (v: string) => void; hint?: string; className?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return (
    <label className={clsx("block text-sm", className)}>
      <span className="mb-1 block font-medium text-slate-700">
        {label}
        {rest.required ? " *" : ""}
      </span>
      <input {...rest} value={value} onChange={(e) => onChange(e.target.value)} className={inputClasses} />
      {hint ? <span className="mt-0.5 block text-xs text-slate-500">{hint}</span> : null}
    </label>
  );
}

function Badge({ tone, children }: { tone: "green" | "blue" | "amber" | "slate"; children: React.ReactNode }) {
  const cls = { green: "bg-green-50 text-green-700 ring-green-600/20", blue: "bg-blue-50 text-blue-700 ring-blue-600/20", amber: "bg-amber-50 text-amber-800 ring-amber-600/20", slate: "bg-slate-100 text-slate-600 ring-slate-500/20" }[tone];
  return <span className={clsx("rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", cls)}>{children}</span>;
}
