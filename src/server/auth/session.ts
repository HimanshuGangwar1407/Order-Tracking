import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { can, type Permission, type Role } from "@/lib/permissions";

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
}

/**
 * The signed-in, active staff user for this request, or null.
 * `getClaims()` verifies the JWT; the profile row (via RLS) supplies role and active flag.
 * Wrapped in React `cache` so a request reads it once however many components ask.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null | "inactive"> => {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, is_active")
    .eq("id", userId)
    .maybeSingle();
  if (!profile || !profile.is_active) return "inactive";
  return { id: profile.id, email: profile.email, fullName: profile.full_name, role: profile.role };
});

/** For pages/layouts: redirects when signed out or inactive. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (user === null) redirect("/login");
  if (user === "inactive") redirect("/account-inactive");
  return user;
}

export class ForbiddenError extends Error {
  constructor(permission: string) {
    super(`Not allowed: ${permission}`);
    this.name = "ForbiddenError";
  }
}

/** For pages: users without the permission are sent back to the dashboard. */
export async function requirePagePermission(permission: Permission): Promise<CurrentUser> {
  const user = await requireUser();
  if (!can(user.role, permission)) redirect("/dashboard");
  return user;
}

/** For server actions and route handlers: throws ForbiddenError when not permitted. */
export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = await requireUser();
  if (!can(user.role, permission)) throw new ForbiddenError(permission);
  return user;
}
