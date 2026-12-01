"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Plus, Trash2 } from "lucide-react";
import { Card, buttonClasses, inputClasses } from "@/components/ui";

import type { FormCourier, ShipmentFormValues, SubmitResult } from "./shipment-form-values";

export type { FormCourier, ShipmentFormValues, SubmitResult };

export function ShipmentForm({
  couriers,
  initial,
  submit,
  editing,
  awbLocked,
  products,
}: {
  couriers: FormCourier[];
  initial: ShipmentFormValues;
  submit: (values: ShipmentFormValues) => Promise<SubmitResult>;
  editing?: boolean;
  awbLocked?: boolean;
  products: { sku: string; name: string }[];
}) {
  const router = useRouter();
  const [v, setV] = useState<ShipmentFormValues>(initial);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof ShipmentFormValues>(k: K, value: ShipmentFormValues[K]) => setV((prev) => ({ ...prev, [k]: value }));
  const courier = couriers.find((c) => c.id === v.courier_id);
  const err = (k: string) => result?.fieldErrors?.[k];
  const itemsTotal = v.items.reduce((n, i) => n + (Number(i.qty) || 0), 0);

  const input = (k: keyof ShipmentFormValues, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-slate-700">{label}</span>
      <input
        {...props}
        value={v[k] as string}
        onChange={(e) => set(k, e.target.value as never)}
        className={clsx(inputClasses, err(k) && "ring-red-400")}
        aria-invalid={Boolean(err(k))}
      />
      {err(k) ? <span className="mt-1 block text-xs text-red-600">{err(k)}</span> : null}
    </label>
  );

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await submit(v);
          setResult(r);
          if (r.ok && r.id) router.push(`/shipments/${r.id}?notice=${encodeURIComponent(r.message)}`);
          else window.scrollTo({ top: 0, behavior: "smooth" });
        });
      }}
    >
      {result && !result.ok ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {result.message}
        </p>
      ) : null}

      <Card title="Courier">
        <div className="grid gap-4 lg:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Courier</span>
            <select
              value={v.courier_id}
              onChange={(e) => set("courier_id", e.target.value)}
              disabled={awbLocked}
              className={clsx(inputClasses, err("courier_id") && "ring-red-400")}
            >
              <option value="">Choose…</option>
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.canBook ? " (can book via API)" : ""}
                  {c.configured ? "" : " (not connected)"}
                </option>
              ))}
            </select>
            {err("courier_id") ? <span className="mt-1 block text-xs text-red-600">{err("courier_id")}</span> : null}
          </label>
          {!editing ? (
            <fieldset className="text-sm">
              <legend className="mb-1 font-medium text-slate-700">How</legend>
              <div className="space-y-1.5">
                <label className={clsx("flex items-start gap-2", courier && !courier.canBook && "opacity-50")}>
                  <input type="radio" name="mode" checked={v.mode === "book"} disabled={Boolean(courier && !courier.canBook)} onChange={() => set("mode", "book")} className="mt-0.5 accent-brand" />
                  <span>
                    <strong>Book with the courier</strong>: the app requests an AWB and the label from the courier&apos;s API.
                    {courier && !courier.canBook ? <span className="block text-xs text-slate-500">{courier.name} bookings aren&apos;t available through its API.</span> : null}
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" name="mode" checked={v.mode === "track"} onChange={() => set("mode", "track")} className="mt-0.5 accent-brand" />
                  <span>
                    <strong>I already have an AWB</strong>: booked in the courier&apos;s panel; the app tracks it.
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" name="mode" checked={v.mode === "draft"} onChange={() => set("mode", "draft")} className="mt-0.5 accent-brand" />
                  <span>
                    <strong>Save as draft</strong>: book or add the AWB later.
                  </span>
                </label>
              </div>
            </fieldset>
          ) : null}
          {(editing ? !awbLocked : v.mode === "track") ? (
            <div className="lg:col-span-2 lg:w-1/2">{input("awb", "AWB / tracking ID", { autoComplete: "off", className: "font-mono" })}</div>
          ) : null}
          {awbLocked ? <p className="text-sm text-slate-500 lg:col-span-2">This shipment was booked through the courier&apos;s API, so its courier and AWB can&apos;t be changed.</p> : null}
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Customer and delivery address">
          <div className="grid gap-3 sm:grid-cols-2">
            {input("customer_name", "Contact name", { required: true, maxLength: 200 })}
            {input("customer_company", "Company / distributor (optional)", { maxLength: 200 })}
            {input("phone", "Phone", { inputMode: "tel", maxLength: 30 })}
            {input("email", "Email (optional)", { type: "email" })}
            <div className="sm:col-span-2">{input("address1", "Address", { required: true, maxLength: 300 })}</div>
            <div className="sm:col-span-2">{input("address2", "Address line 2 / landmark (optional)", { maxLength: 300 })}</div>
            {input("city", "City", { required: true })}
            {input("state", "State")}
            {input("postal_code", "PIN / postal code", { required: true, inputMode: "numeric" })}
            {input("country", "Country (2 letters)", { required: true, maxLength: 2 })}
          </div>
        </Card>

        <Card title="Order, package and payment">
          <div className="grid gap-3 sm:grid-cols-2">
            {input("order_no", "Order no.", { required: true, maxLength: 100 })}
            {input("invoice_no", "Invoice no. (optional)", { maxLength: 100 })}
            {input("weight_kg", "Weight (kg)", { type: "number", step: "0.001", min: "0" })}
            <div className="grid grid-cols-3 gap-2 sm:col-span-1">
              {input("length_cm", "L (cm)", { type: "number", step: "0.1", min: "0" })}
              {input("width_cm", "W (cm)", { type: "number", step: "0.1", min: "0" })}
              {input("height_cm", "H (cm)", { type: "number", step: "0.1", min: "0" })}
            </div>
            {input("declared_value", "Declared value", { type: "number", step: "0.01", min: "0" })}
            {input("currency", "Currency", { maxLength: 3 })}
            <fieldset className="text-sm sm:col-span-2">
              <legend className="mb-1 font-medium text-slate-700">Payment</legend>
              <div className="flex gap-4">
                <label className="flex items-center gap-2">
                  <input type="radio" checked={v.payment_type === "PREPAID"} onChange={() => set("payment_type", "PREPAID")} className="accent-brand" /> Prepaid
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" checked={v.payment_type === "COD"} onChange={() => set("payment_type", "COD")} className="accent-brand" /> Cash on delivery (COD)
                </label>
              </div>
            </fieldset>
            {v.payment_type === "COD" ? input("cod_amount", "COD amount to collect", { type: "number", step: "0.01", min: "0", required: true }) : null}
          </div>
        </Card>
      </div>

      <Card title={`Products (${v.items.length} line${v.items.length === 1 ? "" : "s"}, ${itemsTotal} unit${itemsTotal === 1 ? "" : "s"})`}>
        <datalist id="product-skus">
          {products.map((p) => (
            <option key={p.sku} value={p.sku}>
              {p.name}
            </option>
          ))}
        </datalist>
        <div className="space-y-2">
          {v.items.map((item, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_2fr_1fr_6rem_auto] sm:items-end">
              <label className="text-xs text-slate-500">
                SKU
                <input
                  list="product-skus"
                  value={item.sku}
                  onChange={(e) => {
                    const sku = e.target.value;
                    const known = products.find((p) => p.sku === sku);
                    setV((prev) => ({ ...prev, items: prev.items.map((it, j) => (j === i ? { ...it, sku, name: known && !it.name ? known.name : it.name } : it)) }));
                  }}
                  className={inputClasses}
                />
              </label>
              <label className="text-xs text-slate-500">
                Product name
                <input value={item.name} onChange={(e) => setV((prev) => ({ ...prev, items: prev.items.map((it, j) => (j === i ? { ...it, name: e.target.value } : it)) }))} className={inputClasses} />
              </label>
              <label className="text-xs text-slate-500">
                Batch / lot no.
                <input value={item.batch_no} onChange={(e) => setV((prev) => ({ ...prev, items: prev.items.map((it, j) => (j === i ? { ...it, batch_no: e.target.value } : it)) }))} className={inputClasses} />
              </label>
              <label className="text-xs text-slate-500">
                Qty
                <input type="number" min={1} value={item.qty} onChange={(e) => setV((prev) => ({ ...prev, items: prev.items.map((it, j) => (j === i ? { ...it, qty: e.target.value } : it)) }))} className={inputClasses} />
              </label>
              <button
                type="button"
                onClick={() => setV((prev) => ({ ...prev, items: prev.items.filter((_, j) => j !== i) }))}
                className="mb-1 justify-self-start rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                aria-label="Remove product line"
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          {err("items") ? <p className="text-xs text-red-600">{err("items")}</p> : null}
          <button type="button" className={clsx(buttonClasses.secondary, "py-1.5")} onClick={() => setV((prev) => ({ ...prev, items: [...prev.items, { sku: "", name: "", batch_no: "", qty: "1" }] }))}>
            <Plus className="size-4" aria-hidden /> Add product
          </button>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={buttonClasses.primary}>
          {pending
            ? v.mode === "book"
              ? "Booking with the courier…"
              : "Saving…"
            : editing
              ? "Save changes"
              : v.mode === "book"
                ? "Create and book"
                : v.mode === "track"
                  ? "Create and track"
                  : "Save draft"}
        </button>
        <button type="button" className={buttonClasses.secondary} onClick={() => router.back()}>
          Cancel
        </button>
      </div>
    </form>
  );
}
