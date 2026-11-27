import type { Metadata } from "next";
import { ComingSoon } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";

export const metadata: Metadata = { title: "Couriers" };

export default async function Page() {
  await requirePagePermission("couriers.manage");
  return (
    <ComingSoon title="Couriers" phase={2}>
      Add courier accounts, store encrypted API credentials, test connections and enable or disable each courier.
    </ComingSoon>
  );
}
