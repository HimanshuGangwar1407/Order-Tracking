"use client";

import { useActionState, useState, useTransition } from "react";
import clsx from "clsx";
import {
  ActionForm,
  Field,
  ResultMessage,
  SubmitButton,
  TextInput,
  type ActionResult,
} from "@/components/forms";
import { buttonClasses, inputClasses } from "@/components/ui";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/permissions";
import {
  changeRoleAction,
  createUserAction,
  inviteUserAction,
  resendInviteAction,
  setActiveAction,
  setPasswordAction,
} from "./actions";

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
  const [settingPassword, setSettingPassword] = useState(false);
  const run = (fn: () => Promise<ActionResult>) =>
    start(async () => setResult(await fn()));

  return (
    <tr className={clsx(!user.active && "opacity-70")}>
      <td className="py-2 pr-4">
        <div className="font-medium text-slate-900">
          {user.name || user.email}{" "}
          {user.isMe ? (
            <span className="text-xs font-normal text-slate-500">(you)</span>
          ) : null}
        </div>
        <div className="text-xs text-slate-500">{user.email}</div>
        {result ? (
          <div className="mt-1 max-w-sm">
            <ResultMessage result={result} />
          </div>
        ) : null}
        {settingPassword ? (
          <div className="max-w-md">
            <SetPasswordForm
              user={user}
              onDone={(r) => {
                setSettingPassword(false);
                setResult(r.message ? r : null);
              }}
            />
          </div>
        ) : null}
      </td>
      <td className="py-2 pr-4">
        <select
          aria-label={`Role for ${user.email}`}
          defaultValue={user.role}
          disabled={pending || user.isMe}
          onChange={(e) =>
            run(() => changeRoleAction(user.id, e.target.value as Role))
          }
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
        <span
          className={clsx(
            "rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
            STATUS_CLASS[user.status],
          )}
        >
          {user.status}
        </span>
      </td>
      <td className="py-2 pr-4 text-slate-600">{user.lastSignIn}</td>
      <td className="py-2 text-right">
        <div className="flex flex-wrap justify-end gap-x-3 gap-y-1">
          <button
            type="button"
            disabled={pending || settingPassword}
            onClick={() => {
              setResult(null);
              setSettingPassword(true);
            }}
            className="text-xs text-brand hover:underline"
          >
            {user.isMe ? "Change my password" : "Set password"}
          </button>
          {user.isMe ? null : (
            <>
              {user.status === "Invited" ? (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => resendInviteAction(user.email))}
                  className="text-xs text-brand hover:underline"
                >
                  Resend invite
                </button>
              ) : null}
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (
                    user.active &&
                    !window.confirm(
                      `Deactivate ${user.email}? They will be signed out and can't sign in until reactivated.`,
                    )
                  )
                    return;
                  run(() => setActiveAction(user.id, !user.active));
                }}
                className={clsx(
                  "text-xs hover:underline",
                  user.active ? "text-red-600" : "text-green-700",
                )}
              >
                {user.active ? "Deactivate" : "Reactivate"}
              </button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

/** 16 characters from an alphabet without look-alikes (0/O, 1/l/I), from the browser's CSPRNG. */
export function generatePassword(length = 16): string {
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*?";
  const out: string[] = [];
  const bytes = new Uint8Array(1);
  while (out.length < length) {
    crypto.getRandomValues(bytes);
    // Rejection sampling keeps every character equally likely.
    if (bytes[0]! < Math.floor(256 / alphabet.length) * alphabet.length)
      out.push(alphabet[bytes[0]! % alphabet.length]!);
  }
  return out.join("");
}

/** Password box with Show/Hide and Generate. The value stays in this browser tab only. */
export function PasswordInput({
  name,
  label,
  value,
  onChange,
}: {
  name?: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="text-sm">
      <label
        htmlFor={`pw-${label}`}
        className="mb-1 block font-medium text-slate-700"
      >
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={`pw-${label}`}
          name={name}
          type={shown ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="new-password"
          minLength={8}
          maxLength={72}
          required
          spellCheck={false}
          className={clsx(inputClasses, "min-w-0 flex-1 font-mono")}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          className={buttonClasses.secondary}
        >
          {shown ? "Hide" : "Show"}
        </button>
        <button
          type="button"
          onClick={() => {
            onChange(generatePassword());
            setShown(true);
          }}
          className={buttonClasses.secondary}
        >
          Generate
        </button>
      </div>
      <span className="mt-1 block text-xs text-slate-500">
        At least 8 characters. Copy it now: the app never shows or emails it
        again.
      </span>
    </div>
  );
}

/** Add a user with a password the admin sets (no email is sent). */
export function AddUserForm() {
  const [password, setPassword] = useState("");
  const [result, formAction] = useActionState(
    async (prev: ActionResult | null, form: FormData) => {
      const r = await createUserAction(prev, form);
      if (r.ok) setPassword("");
      return r;
    },
    null,
  );
  return (
    <form action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name">
          <TextInput name="full_name" required maxLength={120} />
        </Field>
        <Field label="Email">
          <TextInput name="email" type="email" required autoComplete="off" />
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
      </div>
      <PasswordInput
        name="password"
        label="Password"
        value={password}
        onChange={setPassword}
      />
      <SubmitButton pendingText="Adding…">Add user</SubmitButton>
      <ResultMessage result={result} />
    </form>
  );
}

/** Inline "Set password" for one user. */
function SetPasswordForm({
  user,
  onDone,
}: {
  user: UserView;
  onDone: (r: ActionResult) => void;
}) {
  const [password, setPassword] = useState("");
  const [pending, start] = useTransition();
  return (
    <form
      className="mt-2 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await setPasswordAction(user.id, password);
          if (r.ok) setPassword("");
          onDone(r);
        });
      }}
    >
      <PasswordInput
        label={`New password for ${user.email}`}
        value={password}
        onChange={setPassword}
      />
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className={buttonClasses.primary}
        >
          {pending ? "Saving…" : "Save password"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => onDone({ ok: true, message: "" })}
          className={buttonClasses.secondary}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
