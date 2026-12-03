"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { pushFulfillment } from "@/server/shopify/fulfill";

/** Send the tracking to Shopify again (after a failed attempt). Admin and Dispatch. */
export async function retryFulfillmentAction(orderId: string): Promise<{ ok: boolean; message: string }> {
  let user;
  try {
    user = await requirePermission("shipments.write");
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "Only Admin and Dispatch users can update Shopify." };
    throw e;
  }
  if (!z.uuid().safeParse(orderId).success) return { ok: false, message: "Unknown order." };
  const db = supabaseAdmin();
  const r = await pushFulfillment(db, orderId);
  await audit(db, { actorId: user.id, action: r.ok ? "shopify.fulfillment" : "shopify.fulfillment_failed", entity: "shopify_orders", entityId: orderId, meta: { retry: true, message: r.message.slice(0, 300) } });
  revalidatePath("/shopify-orders");
  return r;
}
