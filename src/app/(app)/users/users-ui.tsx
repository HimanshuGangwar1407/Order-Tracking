"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { ActionForm, Field, ResultMessage, SubmitButton, TextInput, type ActionResult } from "@/components/forms";
import { inputClasses } from "@/components/ui";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/permissions";
import { changeRoleAction, inviteUserAction, resendInviteAction, setActiveAction } from "./actions";

export interface UserView {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  status: "Active" | "Invited" | "Deactivated";
  lastSignIn: string;
  isMe: boolean;
}

export function InviteForm() {
  return (
    <ActionForm action={inviteUserAction}>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_14rem_auto] sm:items-end">
        <Field label="Name">
          <TextInput name="full_name" required maxLength={120} />
        </Field>
        <Field label="Email">
          <TextInput name="email" type="email" required />
        </Field>
        <Field label="Role">
          <select name="role" defaultValue="dispatch" className={inputClasses}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </Field>
        <SubmitButton pendingText="Sending…">Send invite</SubmitButton>
      </div>
    </ActionForm>
  );
}

const STATUS_CLASS = {
  Active: "bg-green-50 text-green-700 ring-green-600/20",
  Invited: "bg-blue-50 text-blue-700 ring-blue-600/20",
  Deactivated: "bg-slate-100 text-slate-600 ring-slate-500/20",
};

export function UserRow({ user }: { user: UserView }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const run = (fn: () => Promise<ActionResult>) => start(async () => setResult(await fn()));

  return (
    <tr className={clsx(!user.active && "opacity-70")}>
      <td className="py-2 pr-4">
        <div className="font-medium text-slate-900">
          {user.name || user.email} {user.isMe ? <span className="text-xs font-normal text-slate-500">(you)</span> : null}
        </div>
        <div className="text-xs text-slate-500">{user.email}</div>
        {result ? <div className="mt-1 max-w-sm"><ResultMessage result={result} /></div> : null}
      </td>
      <td className="py-2 pr-4">
        <select
          aria-label={`Role for ${user.email}`}
          defaultValue={user.role}
          disabled={pending || user.isMe}
          onChange={(e) => run(() => changeRoleAction(user.id, e.target.value as Role))}
          className={clsx(inputClasses, "w-auto py-1")}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </td>
      <td className="py-2 pr-4">
        <span className={clsx("rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", STATUS_CLASS[user.status])}>{user.status}</span>
      </td>
      <td className="py-2 pr-4 text-slate-600">{user.lastSignIn}</td>
      <td className="py-2 text-right">
        {user.isMe ? null : (
          <div className="flex justify-end gap-2">
            {user.status === "Invited" ? (
              <button type="button" disabled={pending} onClick={() => run(() => resendInviteAction(user.email))} className="text-xs text-brand hover:underline">
                Resend invite
              </button>
            ) : null}
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (user.active && !window.confirm(`Deactivate ${user.email}? They will be signed out and can't sign in until reactivated.`)) return;
                run(() => setActiveAction(user.id, !user.active));
              }}
              className={clsx("text-xs hover:underline", user.active ? "text-red-600" : "text-green-700")}
            >
              {user.active ? "Deactivate" : "Reactivate"}
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}
