import type { Metadata } from "next";
import { ComingSoon } from "@/components/ui";
import { requirePagePermission } from "@/server/auth/session";

export const metadata: Metadata = { title: "Reports" };

export default async function Page() {
  await requirePagePermission("reports.read");
  return (
    <ComingSoon title="Reports" phase={6}>
      Courier performance, SLA breaches, region breakdowns, Excel/CSV/PDF exports and scheduled email reports.
    </ComingSoon>
  );
}
