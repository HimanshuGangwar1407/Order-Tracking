"use client";

import { useActionState } from "react";
import Link from "next/link";
import { requestPasswordReset, signIn, type LoginState } from "./actions";
import { buttonClasses, inputClasses } from "@/components/ui";

export function LoginForm({ next, resetMode }: { next?: string; resetMode?: boolean }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(signIn, {});
  const [resetState, resetAction, resetting] = useActionState<LoginState, FormData>(requestPasswordReset, {});

  if (resetMode) {
    return (
      <form action={resetAction} className="space-y-4">
        <p className="text-sm text-slate-600">Enter your email and we&apos;ll send you a link to set a new password.</p>
        <div>
          <label htmlFor="email" className="mb-1 block text-sm font-medium text-slate-700">
            Email
          </label>
          <input id="email" name="email" type="email" autoComplete="email" required className={inputClasses} />
        </div>
        {resetState.error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {resetState.error}
          </p>
        ) : null}
        {resetState.message ? (
          <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
            {resetState.message}
          </p>
        ) : null}
        <button type="submit" disabled={resetting} className={`${buttonClasses.primary} w-full`}>
          {resetting ? "Sending…" : "Send reset link"}
        </button>
        <Link href="/login" className="block text-center text-sm text-slate-600 hover:text-slate-900">
          Back to sign in
        </Link>
      </form>
    );
  }

  return (
    <form action={action} className="space-y-4">
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <div>
        <label htmlFor="email" className="mb-1 block text-sm font-medium text-slate-700">
          Email
        </label>
        <input id="email" name="email" type="email" autoComplete="email" required className={inputClasses} />
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between">
          <label htmlFor="password" className="block text-sm font-medium text-slate-700">
            Password
          </label>
          <Link href="/login?reset=1" className="text-xs text-slate-500 hover:text-slate-800">
            Forgot password?
          </Link>
        </div>
        <input id="password" name="password" type="password" autoComplete="current-password" required className={inputClasses} />
      </div>
      {state.error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </p>
      ) : null}
      <button type="submit" disabled={pending} className={`${buttonClasses.primary} w-full`}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
