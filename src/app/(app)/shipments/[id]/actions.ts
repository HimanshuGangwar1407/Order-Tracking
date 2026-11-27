"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { STATUS_META } from "@/lib/status";
import { audit } from "@/server/audit/audit";
import { ForbiddenError, requirePermission } from "@/server/auth/session";
import { refreshShipmentTracking } from "@/server/tracking/ingest";

export interface RefreshState {
  ok?: boolean;
  message?: string;
}

export async function refreshTrackingAction(shipmentId: string): Promise<RefreshState> {
  let userId: string;
  try {
    userId = (await requirePermission("tracking.refresh")).id;
  } catch (e) {
    if (e instanceof ForbiddenError) return { ok: false, message: "You don't have permission to refresh tracking." };
    throw e;
  }
  const id = z.uuid().safeParse(shipmentId);
  if (!id.success) return { ok: false, message: "Invalid shipment." };

  const db = supabaseAdmin();
  try {
    const outcome = await refreshShipmentTracking(db, id.data);
    await audit(db, {
      actorId: userId,
      action: "tracking.refresh",
      entity: "shipments",
      entityId: id.data,
      meta: { inserted: outcome.inserted, status: outcome.state.current_status },
    });
    revalidatePath(`/shipments/${id.data}`);
    const changed = outcome.previousStatus !== outcome.state.current_status;
    return {
      ok: true,
      message:
        outcome.inserted === 0
          ? "Up to date: no new events from the courier."
          : `${outcome.inserted} new event${outcome.inserted === 1 ? "" : "s"}${
              changed ? `; status is now ${STATUS_META[outcome.state.current_status].label}` : ""
            }.`,
    };
  } catch (e) {
    return { ok: false, message: `Refresh failed: ${e instanceof Error ? e.message : "unknown error"}` };
  }
}
