import { signOut } from "../login/actions";
import { buttonClasses } from "@/components/ui";

export default function AccountInactivePage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="max-w-sm rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-base font-semibold text-slate-900">Account not active</h1>
        <p className="mt-2 text-sm text-slate-500">
          You are signed in, but your account has no role yet or has been deactivated. Ask an administrator to activate it.
        </p>
        <form action={signOut} className="mt-5">
          <button className={buttonClasses.secondary}>Sign out</button>
        </form>
      </div>
    </main>
  );
}
