import type { Metadata } from "next";
import { ComingSoon } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";

export const metadata: Metadata = { title: "Settings" };

export default async function Page() {
  await requirePagePermission("settings.manage");
  return (
    <ComingSoon title="Settings" phase={6}>
      Company name, brand colour, logo, timezone and SLA defaults.
    </ComingSoon>
  );
}
