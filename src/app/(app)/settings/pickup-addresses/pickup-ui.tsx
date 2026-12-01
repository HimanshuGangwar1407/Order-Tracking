"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { ActionForm, Field, ResultMessage, SubmitButton, TextInput, type ActionResult } from "@/components/forms";
import { buttonClasses, inputClasses } from "@/components/ui";
import { archiveAddressAction, courierAddressesAction, linkAction, registerAction, saveAddressAction, setDefaultAction } from "./actions";

export interface AddressView {
  id: string;
  name: string;
  contact_name: string;
  phone: string;
  email: string | null;
  address1: string;
  address2: string | null;
  city: string;
  state: string;
  postal_code: string;
  gstin: string | null;
  is_default: boolean;
  registrations: Record<string, { ref?: string; test?: boolean; how?: string } | undefined>;
}
export interface CourierView {
  id: string;
  name: string;
  adapterKey: string;
  canRegister: boolean;
  canList: boolean;
  refHint: string;
}

export function AddressForm({ address, onDone }: { address?: AddressView; onDone?: () => void }) {
  const a = address;
  return (
    <ActionForm
      action={async (prev, form) => {
        const r = await saveAddressAction(prev, form);
        if (r.ok) onDone?.();
        return r;
      }}
    >
      <input type="hidden" name="id" value={a?.id ?? ""} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name (shown to couriers)" hint="e.g. Roorkee warehouse. Delhivery and Ekart know the address by this name.">
          <TextInput name="name" defaultValue={a?.name} required maxLength={80} />
        </Field>
        <Field label="Contact person">
          <TextInput name="contact_name" defaultValue={a?.contact_name} required />
        </Field>
        <Field label="Phone">
          <TextInput name="phone" defaultValue={a?.phone} required inputMode="tel" />
        </Field>
        <Field label="Email">
          <TextInput name="email" type="email" defaultValue={a?.email ?? ""} />
        </Field>
        <Field label="Address" className="sm:col-span-2">
          <TextInput name="address1" defaultValue={a?.address1} required />
        </Field>
        <Field label="Address line 2" className="sm:col-span-2">
          <TextInput name="address2" defaultValue={a?.address2 ?? ""} />
        </Field>
        <Field label="City">
          <TextInput name="city" defaultValue={a?.city} required />
        </Field>
        <Field label="State">
          <TextInput name="state" defaultValue={a?.state} required />
        </Field>
        <Field label="PIN code">
          <TextInput name="postal_code" defaultValue={a?.postal_code} required inputMode="numeric" pattern="\d{6}" maxLength={6} />
        </Field>
        <Field label="GSTIN" hint="Required for Ekart bookings.">
          <TextInput name="gstin" defaultValue={a?.gstin ?? ""} maxLength={15} className="uppercase" />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_default" defaultChecked={a?.is_default} className="size-4 accent-brand" /> Default pickup address
      </label>
      <SubmitButton>{a ? "Save address" : "Add pickup address"}</SubmitButton>
    </ActionForm>
  );
}

export function AddressCard({ address, couriers, testMode }: { address: AddressView; couriers: CourierView[]; testMode: boolean }) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const run = (fn: () => Promise<ActionResult>) => start(async () => setResult(await fn()));
  const a = address;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium text-slate-900">
            {a.name} {a.is_default ? <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">Default</span> : null}
          </p>
          <p className="text-sm text-slate-600">
            {a.contact_name} · {a.phone}
            {a.email ? ` · ${a.email}` : ""}
          </p>
          <p className="text-sm text-slate-600">{[a.address1, a.address2, a.city, a.state, a.postal_code].filter(Boolean).join(", ")}</p>
          <p className="text-xs text-slate-500">GSTIN: {a.gstin ?? "not set"}</p>
        </div>
        <div className="flex gap-3 text-xs">
          <button type="button" className="text-brand hover:underline" onClick={() => setEditing((e) => !e)}>
            {editing ? "Close" : "Edit"}
          </button>
          {!a.is_default ? (
            <button type="button" disabled={pending} className="text-brand hover:underline" onClick={() => run(() => setDefaultAction(a.id))}>
              Make default
            </button>
          ) : null}
          <button
            type="button"
            disabled={pending}
            className="text-red-600 hover:underline"
            onClick={() => {
              if (window.confirm(`Archive "${a.name}"? It won't be offered for new bookings.`)) run(() => archiveAddressAction(a.id));
            }}
          >
            Archive
          </button>
        </div>
      </div>
      {editing ? (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <AddressForm address={a} onDone={() => setEditing(false)} />
        </div>
      ) : null}
      <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
        <p className="text-xs font-medium text-slate-500">Registered with</p>
        {couriers.map((c) => (
          <Registration key={c.id} address={a} courier={c} testMode={testMode} />
        ))}
      </div>
      {result ? <div className="mt-2"><ResultMessage result={result} /></div> : null}
    </div>
  );
}

function Registration({ address, courier, testMode }: { address: AddressView; courier: CourierView; testMode: boolean }) {
  const reg = address.registrations?.[courier.adapterKey];
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [linking, setLinking] = useState(false);
  const [ref, setRef] = useState("");
  const [options, setOptions] = useState<{ ref: string; name: string; postalCode: string }[] | null>(null);
  const run = (fn: () => Promise<ActionResult>) => start(async () => setResult(await fn()));
  const openLink = () => {
    setLinking(true);
    if (courier.canList && !options) start(async () => setOptions(await courierAddressesAction(courier.id)));
  };
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong className="text-slate-900">{courier.name}:</strong>{" "}
          {reg?.ref ? (
            <span className={clsx(reg.test ? "text-amber-700" : "text-green-700")}>
              {reg.test ? "test registration" : "registered"} as “{reg.ref}”
            </span>
          ) : (
            <span className="text-slate-500">not registered</span>
          )}
        </span>
        <span className="flex gap-3 text-xs">
          <button type="button" disabled={pending} className="text-brand hover:underline" onClick={openLink}>
            Link existing
          </button>
          {courier.canRegister ? (
            <button
              type="button"
              disabled={pending}
              className="text-brand hover:underline"
              onClick={() => {
                if (testMode || window.confirm(`Create this pickup address in your ${courier.name} account?`)) run(() => registerAction(address.id, courier.id));
              }}
            >
              {pending ? "Working…" : testMode ? "Register (test)" : "Register with " + courier.name}
            </button>
          ) : null}
        </span>
      </div>
      {linking ? (
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = await linkAction(address.id, courier.id, ref);
              if (r.ok) setLinking(false);
              return r;
            });
          }}
        >
          {options?.length ? (
            <select value={ref} onChange={(e) => setRef(e.target.value)} className={clsx(inputClasses, "w-auto py-1 text-xs")} aria-label={`${courier.name} pickup location`}>
              <option value="">Choose…</option>
              {options.map((o) => (
                <option key={o.ref} value={o.ref}>
                  {o.name} ({o.postalCode}){o.postalCode === address.postal_code ? " · same PIN" : ""}
                </option>
              ))}
            </select>
          ) : (
            <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder={courier.refHint} aria-label={`${courier.name} reference`} className={clsx(inputClasses, "w-64 py-1 text-xs")} />
          )}
          <button type="submit" disabled={pending || !ref} className={clsx(buttonClasses.secondary, "py-1 text-xs")}>
            Link
          </button>
          <button type="button" className="text-xs text-slate-500" onClick={() => setLinking(false)}>
            Cancel
          </button>
        </form>
      ) : null}
      {result ? <div className="mt-1 text-xs"><ResultMessage result={result} /></div> : null}
    </div>
  );
}
