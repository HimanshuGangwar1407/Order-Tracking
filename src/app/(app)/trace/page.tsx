import type { Metadata } from "next";
import { ComingSoon } from "@/components/ui";
import { requireUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Product Trace" };

export default async function Page() {
  await requireUser();
  return (
    <ComingSoon title="Product Trace" phase={4}>
      Trace any SKU or batch/lot number to the customers who received it, when, and via which courier.
    </ComingSoon>
  );
}
