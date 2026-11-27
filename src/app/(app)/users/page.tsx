import type { Metadata } from "next";
import { ComingSoon } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";

export const metadata: Metadata = { title: "Users" };

export default async function Page() {
  await requirePagePermission("users.manage");
  return (
    <ComingSoon title="Users" phase={6}>
      Invite users, assign roles and review the audit trail.
    </ComingSoon>
  );
}
