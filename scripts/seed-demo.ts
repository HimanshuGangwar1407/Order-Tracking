/**
 * Load realistic demo data into the configured Supabase project.
 *
 *   npm run seed:demo            load ~300 demo shipments (refuses if demo data is already loaded)
 *   npm run seed:demo -- --reset remove the existing demo data first, then load it again
 *
 * Every row is marked is_demo = true and can be removed in the app (Settings → Remove demo data).
 * Real rows are never changed. Demo shipments are never polled against the couriers' APIs.
 */
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";
import { delhiveryStatusMap } from "../src/lib/couriers/delhivery/status-map";
import { ekartStatusMap } from "../src/lib/couriers/ekart/status-map";
import { shipwayStatusMap } from "../src/lib/couriers/shipway/status-map";
import { generateDemoData, type DemoCourier } from "../src/server/demo/generate";
import { signaturePng } from "../src/server/demo/signature-png";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) {
    console.error(`Missing ${k} (set it in .env.local).`);
    process.exit(1);
  }
  return v;
};
const db = createClient<Database>(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const reset = process.argv.includes("--reset");

async function insert(table: string, rows: Record<string, unknown>[], size = 200) {
  for (let i = 0; i < rows.length; i += size) {
    const { error } = await db.from(table as "shipments").insert(rows.slice(i, i + size) as never);
    if (error) throw new Error(`${table}: ${error.message}`);
  }
}

export async function removeDemo() {
  const { data: pods } = await db.from("proof_of_delivery").select("signature_path, photo_path, shipment:shipments!inner(is_demo)").eq("shipment.is_demo", true);
  const files = (pods ?? []).flatMap((p) => [p.signature_path, p.photo_path]).filter((p): p is string => Boolean(p));
  for (let i = 0; i < files.length; i += 100) await db.storage.from("pods").remove(files.slice(i, i + 100));
  for (const table of ["remittances", "shipments", "customers", "products"] as const) {
    const { error } = await db.from(table).delete().eq("is_demo", true);
    if (error) throw new Error(`delete ${table}: ${error.message}`);
  }
}

async function main() {
  const { count } = await db.from("shipments").select("id", { count: "exact", head: true }).eq("is_demo", true);
  if (count && !reset) {
    console.log(`Demo data is already loaded (${count} shipments). Use "npm run seed:demo -- --reset" to reload it.`);
    return;
  }
  if (count) {
    console.log(`Removing ${count} existing demo shipments…`);
    await removeDemo();
  }

  const { data: couriers, error } = await db.from("couriers").select("id, code").in("code", ["delhivery", "ekart", "shipway"]);
  if (error) throw error;
  const maps = { delhivery: delhiveryStatusMap, ekart: ekartStatusMap, shipway: shipwayStatusMap };
  const demoCouriers: DemoCourier[] = (couriers ?? []).map((c) => ({ id: c.id, code: c.code as DemoCourier["code"], mapping: maps[c.code as keyof typeof maps] }));
  if (demoCouriers.length === 0) throw new Error("No Delhivery, Ekart or Shipway courier rows found: apply the migrations first.");

  const { data: staff } = await db.from("profiles").select("id").eq("role", "admin").eq("is_active", true).order("created_at").limit(1).maybeSingle();
  const data = generateDemoData({ now: new Date(), couriers: demoCouriers, staffId: staff?.id ?? null });

  // Products: reuse an existing row when a real product already has the same SKU.
  const { data: existing } = await db.from("products").select("id, sku").in("sku", data.products.map((p) => p.sku));
  const idBySku = new Map((existing ?? []).map((p) => [p.sku, p.id]));
  const newProducts = data.products.filter((p) => !idBySku.has(p.sku));
  await insert("products", newProducts);
  const remap = new Map(data.products.map((p) => [p.id, idBySku.get(p.sku) ?? p.id]));
  for (const item of data.items) item.product_id = remap.get(item.product_id as string);

  console.log(`Loading ${data.shipments.length} shipments, ${data.events.length} tracking events…`);
  await insert("customers", data.customers);
  await insert("shipments", data.shipments, 100);
  await insert("shipment_items", data.items);
  await insert("tracking_events", data.events, 500);
  await insert("proof_of_delivery", data.pods);
  await insert("remittances", data.remittances);
  await insert("cod_records", data.cod);
  await insert("remittance_items", data.remittanceItems);
  await insert("shipment_charges", data.charges, 500);
  await db.rpc("refresh_analytics"); // Analytics reads pre-computed fact tables
  await insert("rto_records", data.rto);
  await insert("exceptions", data.exceptions);
  await insert("exception_notes", data.exceptionNotes);
  await insert("shipment_notes", data.shipmentNotes);

  let uploaded = 0;
  for (const sig of data.signatures) {
    const path = `demo/${sig.shipmentId}/signature.png`;
    const { error: upErr } = await db.storage.from("pods").upload(path, signaturePng(sig.receiver), { contentType: "image/png", upsert: true });
    if (upErr) {
      console.warn(`  signature upload skipped: ${upErr.message}`);
      break;
    }
    await db.from("proof_of_delivery").update({ signature_path: path }).eq("shipment_id", sig.shipmentId);
    uploaded++;
  }

  const byStatus = new Map<string, number>();
  for (const s of data.shipments) byStatus.set(s.current_status as string, (byStatus.get(s.current_status as string) ?? 0) + 1);
  console.log("Done. Demo data loaded:");
  console.log(`  ${data.shipments.length} shipments · ${data.customers.length} customers · ${newProducts.length} products · ${data.items.length} items`);
  console.log(`  ${data.events.length} tracking events · ${data.pods.length} PODs (${uploaded} signatures) · ${data.cod.length} COD · ${data.rto.length} RTO`);
  console.log(`  ${data.exceptions.length} exceptions · ${data.shipmentNotes.length} notes`);
  console.log(`  by status: ${[...byStatus].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(", ")}`);
  console.log('Remove it any time in the app: Settings → "Remove demo data".');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
