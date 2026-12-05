import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { AddressCheck } from "./address";
import { applyFilters, parseAnalyticsParams } from "./filters";
import { loadAnalytics } from "./load";
import { ordersInView, type OrderUnit } from "./model";
import { addressCheck } from "./tables";

type Db = SupabaseClient<Database>;

/** Everything the Analytics page and its exports show, for the URL's filters. */
export async function loadView(system: Db, sp: Record<string, string | string[] | undefined>) {
  const params = parseAnalyticsParams(sp);
  const data = await loadAnalytics(system, { demo: params.demo });
  const filtered = applyFilters(data.units, params.filters);
  // City / state per PIN for phone-order address checks (filled by the rebuild from the courier PIN lookup).
  const pins = [...new Set(filtered.filter((u) => u.channel === "DIRECT").map((u) => u.address.courier?.pin).filter((p): p is string => Boolean(p)))];
  const directory = new Map<string, { city: string | null; state: string | null }>();
  for (let i = 0; i < pins.length; i += 300) {
    const { data: rows } = await system.from("pincode_directory").select("pincode, city, state").in("pincode", pins.slice(i, i + 300));
    for (const r of rows ?? []) directory.set(r.pincode, { city: r.city, state: r.state });
  }
  const cache = new Map<string, AddressCheck>();
  const address = (u: OrderUnit) => {
    let a = cache.get(u.key);
    if (!a) cache.set(u.key, (a = addressCheck(u, directory)));
    return a;
  };
  const inView = ordersInView(filtered, params.range, params.costsByOrderDate);
  return { ...params, data, filtered, inView, address };
}
