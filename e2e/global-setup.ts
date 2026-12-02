import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { adminDb, RUN_FILE, type RunInfo } from "./support";

/** Create a temporary Admin and Management user for the click-through. */
export default async function globalSetup() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    /* env from the shell */
  }
  const db = adminDb();
  const run = randomBytes(4).toString("hex");
  const password = `E2e-${randomBytes(12).toString("base64url")}`;
  const make = async (role: "admin" | "management" | "sales") => {
    const email = `e2e-${run}-${role}@example.com`;
    const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { role }, user_metadata: { full_name: `E2E ${role}` } });
    if (error || !data.user) throw new Error(`create ${role}: ${error?.message}`);
    await db.from("profiles").update({ role, is_active: true }).eq("id", data.user.id);
    return { id: data.user.id, email };
  };
  const info: RunInfo = { run, password, startedAt: new Date().toISOString(), admin: await make("admin"), management: await make("management"), sales: await make("sales") };
  writeFileSync(RUN_FILE, JSON.stringify(info));
}
