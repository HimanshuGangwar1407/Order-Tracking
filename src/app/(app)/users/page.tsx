import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { ROLE_LABELS, ROLES } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requirePagePermission } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { AddUserForm, InviteForm, UserRow, type UserView } from "./users-ui";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  const me = await requirePagePermission("users.manage");
  const system = supabaseAdmin();
  const [{ data: profiles }, { data: auth }, settings] = await Promise.all([
    system.from("profiles").select("id, email, full_name, role, is_active, created_at").order("created_at"),
    system.auth.admin.listUsers({ perPage: 1000 }),
    getAppSettings(),
  ]);
  const authById = new Map((auth?.users ?? []).map((u) => [u.id, u]));
  const users: UserView[] = (profiles ?? []).map((p) => {
    const a = authById.get(p.id);
    // "Invited": sent an email invite and hasn't accepted it. Users an admin gave a password are Active.
    const invited = !a?.last_sign_in_at && Boolean(a?.invited_at) && !a?.email_confirmed_at;
    return {
      id: p.id,
      email: p.email,
      name: p.full_name,
      role: p.role,
      active: p.is_active,
      status: !p.is_active ? "Deactivated" : invited ? "Invited" : "Active",
      lastSignIn: a?.last_sign_in_at ? formatDateTime(a.last_sign_in_at, settings.timezone) : "Never",
      isMe: p.id === me.id,
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        description="Add colleagues, set their role and password, and deactivate accounts. Sign-up is closed, and only admins set or reset passwords."
      />

      <Card title="Add a user">
        <AddUserForm />
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-slate-600 hover:text-slate-900">Or send an email invite (they choose their own password)</summary>
          <div className="mt-3">
            <InviteForm />
          </div>
        </details>
      </Card>

      <Card title={`Team (${users.length})`}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-4">Name</th>
                <th className="py-2 pr-4">Role</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Last sign-in</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <UserRow key={u.id} user={u} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="What each role can do">
        <ul className="grid gap-2 text-sm text-slate-600 sm:grid-cols-2">
          {ROLES.map((r) => (
            <li key={r}>
              <strong className="text-slate-900">{ROLE_LABELS[r]}:</strong> {ROLE_HELP[r]}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

const ROLE_HELP: Record<(typeof ROLES)[number], string> = {
  admin: "everything, including couriers, settings, notifications and users.",
  dispatch: "create, import, edit and cancel shipments; work exceptions; COD and returns.",
  sales: "view shipments, refresh tracking, work exceptions and add notes.",
  management: "view everything (dashboards, reports, audit log); cannot change anything.",
};
