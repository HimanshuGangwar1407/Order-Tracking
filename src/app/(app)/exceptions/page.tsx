import type { Metadata } from "next";
import { ComingSoon } from "@/components/ui";
import { requireUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Exceptions" };

export default async function Page() {
  await requireUser();
  return (
    <ComingSoon title="Exceptions" phase={4}>
      Automatic flags for SLA breaches, missed scans, failed attempts, RTO and lost/damaged parcels, with an assignable work queue.
    </ComingSoon>
  );
}
