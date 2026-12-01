import "server-only";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import { supabaseServer } from "@/lib/supabase/server";

export interface CourierChoice {
  id: string;
  code: string;
  name: string;
  configured: boolean;
  canBook: boolean;
  canCancel: boolean;
  canLabel: boolean;
}

/** Enabled real couriers with what their integration can do (for forms and imports). */
export async function courierChoices(): Promise<CourierChoice[]> {
  const db = await supabaseServer();
  const { data } = await db.from("couriers").select("id, code, name, adapter_key, settings, is_enabled").eq("is_enabled", true).neq("adapter_key", "mock").order("name");
  return (data ?? []).map((c) => {
    let caps = { createShipment: false, cancel: false, label: false };
    let configured = false;
    if (findCourierDefinition(c.adapter_key)) {
      try {
        caps = createConfiguredAdapter(c.adapter_key, (c.settings ?? {}) as Record<string, unknown>).capabilities;
        configured = true;
      } catch {
        configured = false;
      }
    }
    return { id: c.id, code: c.code, name: c.name, configured, canBook: configured && caps.createShipment, canCancel: configured && caps.cancel, canLabel: configured && caps.label };
  });
}
