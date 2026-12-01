"use server";

import { revalidatePath } from "next/cache";
import { appUrl } from "@/lib/app-url";
import { z } from "zod";
import type { ActionResult } from "@/components/forms";
import { ROLES, type Role } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";

async function admin(): Promise<{ id: string } | ActionResult> {
  try {
    return { id: (await requirePermission("users.manage")).id };
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "Only administrators can manage users." };
    throw e;
  }
}
const isResult = (v: unknown): v is ActionResult => typeof v === "object" && v !== null && "ok" in v;


const inviteSchema = z.object({
  email: z.email("Enter a valid email address").transform((v) => v.trim().toLowerCase()),
  full_name: z.string().trim().min(1, "Enter the person's name").max(120),
  role: z.enum(ROLES),
});

export async function inviteUserAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const parsed = inviteSchema.safeParse({ email: form.get("email"), full_name: form.get("full_name"), role: form.get("role") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const { email, full_name, role } = parsed.data;

  const system = supabaseAdmin();
  const { data, error } = await system.auth.admin.inviteUserByEmail(email, {
    data: { full_name },
    redirectTo: `${appUrl()}/auth/accept`,
  });
  if (error || !data.user) {
    const msg = /already been registered|already exists/i.test(error?.message ?? "") ? "A user with this email already exists." : error?.message;
    return { ok: false, message: `Invite failed: ${msg ?? "unknown error"}` };
  }
  // The role lives in app_metadata (only the server can set it); a trigger copies it to profiles.
  await system.auth.admin.updateUserById(data.user.id, { app_metadata: { role } });
  await system.from("profiles").update({ role, is_active: true, full_name }).eq("id", data.user.id);
  await audit(system, { actorId: who.id, action: "user.invite", entity: "profiles", entityId: data.user.id, meta: { email, role } });
  revalidatePath("/users");
  return { ok: true, message: `Invitation sent to ${email}. They choose a password from the link in the email.` };
}

/**
 * Passwords are set by admins only: never emailed, stored or logged by the app (Supabase Auth
 * keeps only a hash), and never written to the audit log. The admin shares them privately.
 */
const passwordSchema = z
  .string()
  .min(8, "The password needs at least 8 characters")
  .max(72, "The password can have at most 72 characters")
  .refine((v) => v.trim() === v, "The password can't start or end with a space");

const createSchema = inviteSchema.extend({ password: passwordSchema });

export async function createUserAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const parsed = createSchema.safeParse({ email: form.get("email"), full_name: form.get("full_name"), role: form.get("role"), password: form.get("password") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  const { email, full_name, role, password } = parsed.data;

  const system = supabaseAdmin();
  const { data, error } = await system.auth.admin.createUser({
    email,
    password,
    email_confirm: true, // no confirmation email: the admin vouches for the address
    user_metadata: { full_name },
    app_metadata: { role },
  });
  if (error || !data.user) {
    const msg = /already been registered|already exists/i.test(error?.message ?? "") ? "A user with this email already exists." : error?.message;
    return { ok: false, message: `Couldn't add the user: ${msg ?? "unknown error"}` };
  }
  await system.from("profiles").update({ role, is_active: true, full_name }).eq("id", data.user.id);
  await audit(system, { actorId: who.id, action: "user.create", entity: "profiles", entityId: data.user.id, meta: { email, role, method: "password set by admin" } });
  revalidatePath("/users");
  return { ok: true, message: `${email} can now sign in with the password you set. Share it with them privately.` };
}

export async function setPasswordAction(userId: string, password: string): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  if (!z.uuid().safeParse(userId).success) return { ok: false, message: "Invalid request." };
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };

  const system = supabaseAdmin();
  // email_confirm: an invited user who never opened the link can sign in with this password too.
  const { error } = await system.auth.admin.updateUserById(userId, { password: parsed.data, email_confirm: true });
  if (error) return { ok: false, message: `Couldn't set the password: ${error.message}` };
  await audit(system, { actorId: who.id, action: "user.password_set", entity: "profiles", entityId: userId });
  return { ok: true, message: userId === who.id ? "Your password was changed." : "New password set. Share it with the user privately; their old password no longer works." };
}

async function activeAdmins(): Promise<string[]> {
  const { data } = await supabaseAdmin().from("profiles").select("id").eq("role", "admin").eq("is_active", true);
  return (data ?? []).map((p) => p.id);
}

export async function changeRoleAction(userId: string, role: Role): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  if (!z.uuid().safeParse(userId).success || !ROLES.includes(role)) return { ok: false, message: "Invalid request." };
  if (userId === who.id) return { ok: false, message: "You can't change your own role. Ask another admin." };
  const admins = await activeAdmins();
  if (role !== "admin" && admins.length === 1 && admins[0] === userId) return { ok: false, message: "There must be at least one active admin." };

  const system = supabaseAdmin();
  const { error } = await system.auth.admin.updateUserById(userId, { app_metadata: { role } });
  if (error) return { ok: false, message: error.message };
  await system.from("profiles").update({ role }).eq("id", userId);
  await audit(system, { actorId: who.id, action: "user.role_changed", entity: "profiles", entityId: userId, meta: { role } });
  revalidatePath("/users");
  return { ok: true, message: "Role updated." };
}

export async function setActiveAction(userId: string, active: boolean): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  if (!z.uuid().safeParse(userId).success) return { ok: false, message: "Invalid request." };
  if (userId === who.id) return { ok: false, message: "You can't deactivate yourself." };
  const admins = await activeAdmins();
  if (!active && admins.length === 1 && admins[0] === userId) return { ok: false, message: "There must be at least one active admin." };

  const system = supabaseAdmin();
  // Banning blocks sign-in and token refresh at the Auth level; is_active blocks the app and RLS.
  const { error } = await system.auth.admin.updateUserById(userId, { ban_duration: active ? "none" : "876000h" });
  if (error) return { ok: false, message: error.message };
  await system.from("profiles").update({ is_active: active }).eq("id", userId);
  await audit(system, { actorId: who.id, action: active ? "user.reactivated" : "user.deactivated", entity: "profiles", entityId: userId });
  revalidatePath("/users");
  return { ok: true, message: active ? "User reactivated." : "User deactivated: they can no longer sign in." };
}

export async function resendInviteAction(email: string): Promise<ActionResult> {
  const who = await admin();
  if (isResult(who)) return who;
  const parsed = z.email().safeParse(email);
  if (!parsed.success) return { ok: false, message: "Invalid email." };
  const { error } = await supabaseAdmin().auth.admin.inviteUserByEmail(parsed.data, { redirectTo: `${appUrl()}/auth/accept` });
  if (error) {
    // Already-confirmed users can't be re-invited: send a password reset instead.
    const { error: resetError } = await supabaseAdmin().auth.resetPasswordForEmail(parsed.data, { redirectTo: `${appUrl()}/auth/accept` });
    if (resetError) return { ok: false, message: resetError.message };
    return { ok: true, message: `Password-reset link sent to ${parsed.data}.` };
  }
  return { ok: true, message: `Invitation re-sent to ${parsed.data}.` };
}
