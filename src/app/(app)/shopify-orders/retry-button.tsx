"use client";

import { useState, useTransition } from "react";
import { retryFulfillmentAction } from "./actions";

export function RetryFulfillment({ orderId }: { orderId: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="block">
      <button type="button" disabled={pending} onClick={() => start(async () => setMsg((await retryFulfillmentAction(orderId)).message))} className="text-brand hover:underline disabled:opacity-50">
        {pending ? "Sending…" : "Retry"}
      </button>
      {msg ? <span className="block text-slate-600">{msg}</span> : null}
    </span>
  );
}
