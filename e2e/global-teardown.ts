import { existsSync, readFileSync, rmSync } from "node:fs";
import { adminDb, RUN_FILE, type RunInfo } from "./support";

/** Delete everything the click-through created: E2E-* shipments, its users and their audit rows. */
export default async function globalTeardown() {
  if (!existsSync(RUN_FILE)) return;
  const info = JSON.parse(readFileSync(RUN_FILE, "utf8")) as RunInfo;
  const db = adminDb();
  // Remittances the remittance test uploaded (items cascade), before the shipments they link.
  await db.from("remittances").delete().like("remittance_ref", `E2E-${info.run}%`);
  await db.from("sync_runs").delete().eq("kind", "IMPORT").gte("started_at", info.startedAt).filter("details->>via", "eq", "remittance report");
  await db.from("shipments").delete().like("order_no", `E2E-${info.run}%`);
  await db.from("shopify_orders").delete().like("name", `#E2E-${info.run}%`);
  await db.from("audit_log").delete().eq("entity", "shopify_orders").gte("created_at", info.startedAt);
  await db.from("customers").delete().like("name", `E2E ${info.run}%`);
  // Send a Parcel: saved receivers and the pickup address the tests created (after the shipments).
  await db.from("receivers").delete().like("name", `E2E ${info.run}%`);
  await db.from("pickup_addresses").delete().like("name", `E2E ${info.run}%`);
  await db.from("products").delete().like("sku", `E2E-${info.run}%`);
  await db.from("products").delete().eq("sku", "E2E product");
  // Import runs the report test created (they mention its made-up AWBs).
  await db.from("sync_runs").delete().eq("kind", "IMPORT").gte("started_at", info.startedAt).filter("details->>via", "eq", "report upload");
  // Users the "add a user" test created.
  const { data: listed } = await db.auth.admin.listUsers({ perPage: 1000 });
  for (const u of listed?.users ?? []) {
    if (u.email?.startsWith(`e2e-${info.run}-added`)) {
      await db.from("audit_log").delete().eq("actor_id", u.id);
      await db.auth.admin.deleteUser(u.id);
    }
  }
  for (const u of [info.admin, info.management, info.sales].filter(Boolean)) {
    await db.from("audit_log").delete().eq("actor_id", u.id);
    await db.auth.admin.deleteUser(u.id);
  }
  rmSync(RUN_FILE);
}
