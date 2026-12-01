"use client";

import { useActionState } from "react";
import Link from "next/link";
import { signIn, type LoginState } from "./actions";
import { buttonClasses, inputClasses } from "@/components/ui";

export function LoginForm({ next, resetMode }: { next?: string; resetMode?: boolean }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(signIn, {});

  if (resetMode) {
    // Passwords are set and reset by administrators only (Users page); no self-service reset email.
    return (
      <div className="space-y-4 text-sm">
        <p className="text-slate-700">Forgot your password? Ask an administrator of this app: they can set a new one for you on the Users page.</p>
        <Link href="/login" className="block text-center text-slate-600 hover:text-slate-900">
          Back to sign in
        </Link>
      </div>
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
