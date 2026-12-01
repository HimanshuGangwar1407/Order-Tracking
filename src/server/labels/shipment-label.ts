import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { createConfiguredAdapter, findCourierDefinition } from "@/lib/couriers/registry";
import { getAppSettings } from "@/server/settings";
import type { LabelFile } from "./compose";
import { shippingLabelPdf } from "./label-pdf";

type Db = SupabaseClient<Database>;

export interface ShipmentLabel extends LabelFile {
  awb: string;
  source: "courier" | "app";
}

/**
 * The label for one shipment: the courier's label when it was booked through the courier's API
 * (stored in Storage, fetched again if missing), otherwise the app's 4×6 label. `userDb` decides
 * (RLS) whether the user may see the shipment; `system` reads Storage. Null when not found / no AWB.
 */
export async function getShipmentLabel(userDb: Db, system: Db, id: string, opts: { appLabel?: boolean } = {}): Promise<ShipmentLabel | { error: string; status: number }> {
  const { data: s } = await userDb
    .from("shipments")
    .select("id, awb, order_no, invoice_no, label_path, booked_via_api, is_demo, ship_to_name, ship_to_phone, ship_to_address1, ship_to_address2, ship_to_city, ship_to_state, ship_to_postal_code, ship_to_country, payment_type, cod_amount, currency, weight_kg, created_at, courier:couriers(name, adapter_key, settings), items:shipment_items(sku, qty)")
    .eq("id", id)
    .maybeSingle();
  if (!s) return { error: "not found", status: 404 };
  if (!s.awb) return { error: "This shipment has no AWB yet: book it or add the AWB first.", status: 409 };

  if (!opts.appLabel && s.booked_via_api && !s.is_demo) {
    let path = s.label_path;
    if (!path && s.courier && findCourierDefinition(s.courier.adapter_key)) {
      try {
        const adapter = createConfiguredAdapter(s.courier.adapter_key, (s.courier.settings ?? {}) as Record<string, unknown>);
        if (adapter.capabilities.label) {
          const label = await adapter.getLabel(s.awb);
          path = `${s.id}/${s.awb}.${label.contentType.includes("pdf") ? "pdf" : "png"}`;
          await system.storage.from("labels").upload(path, label.data, { contentType: label.contentType, upsert: true });
          await system.from("shipments").update({ label_path: path }).eq("id", s.id);
        }
      } catch {
        path = null; // fall back to the app's label
      }
    }
    if (path) {
      const { data: file } = await system.storage.from("labels").download(path);
      if (file) return { data: new Uint8Array(await file.arrayBuffer()), contentType: file.type || "application/pdf", awb: s.awb, source: "courier" };
    }
  }

  const settings = await getAppSettings();
  const pdf = await shippingLabelPdf({
    companyName: settings.companyName,
    companyAddress: settings.companyAddress,
    companyPhone: settings.companyPhone,
    courierName: s.courier?.name ?? "Courier",
    awb: s.awb,
    orderNo: s.order_no,
    invoiceNo: s.invoice_no,
    shipTo: {
      name: s.ship_to_name ?? "",
      phone: s.ship_to_phone,
      lines: [s.ship_to_address1, s.ship_to_address2, [s.ship_to_city, s.ship_to_state, s.ship_to_postal_code].filter(Boolean).join(", "), s.ship_to_country !== "IN" ? s.ship_to_country : null].filter((l): l is string => Boolean(l)),
    },
    paymentType: s.payment_type,
    codAmount: s.cod_amount,
    currency: s.currency,
    weightKg: s.weight_kg,
    items: s.items,
    date: new Date(s.created_at).toISOString().slice(0, 10),
  });
  return { data: pdf, contentType: "application/pdf", awb: s.awb, source: "app" };
}
