import { existsSync, readFileSync, rmSync } from "node:fs";
import { adminDb, RUN_FILE, type RunInfo } from "./support";

/** Delete everything the click-through created: E2E-* shipments, its users and their audit rows. */
export default async function globalTeardown() {
  if (!existsSync(RUN_FILE)) return;
  const info = JSON.parse(readFileSync(RUN_FILE, "utf8")) as RunInfo;
  const db = adminDb();
  await db.from("shipments").delete().like("order_no", `E2E-${info.run}%`);
  await db.from("customers").delete().like("name", `E2E ${info.run}%`);
  await db.from("products").delete().like("sku", `E2E-${info.run}%`);
  for (const u of [info.admin, info.management]) {
    await db.from("audit_log").delete().eq("actor_id", u.id);
    await db.auth.admin.deleteUser(u.id);
  }
  rmSync(RUN_FILE);
}
