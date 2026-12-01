"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { buttonClasses, inputClasses } from "@/components/ui";

type Phase = "checking" | "ready" | "invalid" | "saving";

/**
 * Supabase sends invite / reset links in one of three shapes depending on the email template
 * and flow: `?code=` (PKCE), `?token_hash=&type=` (OTP link) or `#access_token=…` (implicit).
 * Handle all three, then let the user choose a password.
 */
export function AcceptForm() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("checking");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = supabaseBrowser();
    (async () => {
      const url = new URL(window.location.href);
      const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
      try {
        if (hash.get("error_description")) throw new Error(hash.get("error_description")!);
        if (url.searchParams.get("code")) {
          const { error } = await supabase.auth.exchangeCodeForSession(url.searchParams.get("code")!);
          if (error) throw error;
        } else if (url.searchParams.get("token_hash")) {
          const { error } = await supabase.auth.verifyOtp({
            token_hash: url.searchParams.get("token_hash")!,
            type: (url.searchParams.get("type") ?? "invite") as EmailOtpType,
          });
          if (error) throw error;
        } else if (hash.get("access_token") && hash.get("refresh_token")) {
          const { error } = await supabase.auth.setSession({
            access_token: hash.get("access_token")!,
            refresh_token: hash.get("refresh_token")!,
          });
          if (error) throw error;
        }
        window.history.replaceState(null, "", "/auth/accept");
        const { data } = await supabase.auth.getUser();
        setPhase(data.user ? "ready" : "invalid");
      } catch (e) {
        setError(e instanceof Error ? e.message : "This link is not valid.");
        setPhase("invalid");
      }
    })();
  }, []);

  if (phase === "checking") return <p className="text-sm text-slate-600">Checking your link…</p>;
  if (phase === "invalid") {
    return (
      <div className="space-y-3 text-sm">
        <p className="text-red-700">{error ?? "This link has expired or was already used."}</p>
        <p className="text-slate-600">
          Ask an administrator to send a new invite, or use{" "}
          <a className="text-brand underline" href="/login?reset=1">
            Forgot password
          </a>
          .
        </p>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const password = String(form.get("password") ?? "");
        if (password.length < 10) return setError("Use at least 10 characters.");
        if (password !== form.get("confirm")) return setError("The passwords don't match.");
        setPhase("saving");
        const { error } = await supabaseBrowser().auth.updateUser({ password });
        if (error) {
          setError(error.message);
          setPhase("ready");
          return;
        }
        router.replace("/dashboard");
        router.refresh();
      }}
    >
      <div>
        <label htmlFor="password" className="mb-1 block text-sm font-medium text-slate-700">
          New password
        </label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required className={inputClasses} />
      </div>
      <div>
        <label htmlFor="confirm" className="mb-1 block text-sm font-medium text-slate-700">
          Repeat password
        </label>
        <input id="confirm" name="confirm" type="password" autoComplete="new-password" required className={inputClasses} />
      </div>
      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={phase === "saving"} className={`${buttonClasses.primary} w-full`}>
        {phase === "saving" ? "Saving…" : "Save password and continue"}
      </button>
    </form>
  );
}
