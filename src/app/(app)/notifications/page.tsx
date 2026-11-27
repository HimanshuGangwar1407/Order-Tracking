import type { Metadata } from "next";
import { ComingSoon } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";

export const metadata: Metadata = { title: "Notifications" };

export default async function Page() {
  await requirePagePermission("settings.manage");
  return (
    <ComingSoon title="Notifications" phase={5}>
      Email, SMS and WhatsApp templates and rules for key shipment stages.
    </ComingSoon>
  );
}
