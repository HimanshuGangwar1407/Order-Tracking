/**
 * End-to-end smoke test against the configured Supabase project and a running app.
 *   npm run dev            (in one terminal)
 *   npm run smoke          (in another; BASE_URL defaults to http://localhost:3000)
 *
 * Signs in as each demo role, checks RLS rules directly, then requests real pages with that
 * user's session cookie. Read-only except for one tracking refresh on a demo shipment.
 */
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "../src/lib/supabase/database.types";
import { refreshShipmentTracking } from "../src/server/tracking/ingest";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUB = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const SECRET = process.env.SUPABASE_SECRET_KEY!;
const PASSWORD = process.env.SEED_USER_PASSWORD!;
const BASE = process.env.BASE_URL ?? "http://localhost:3000";

let failures = 0;
const ok = (cond: unknown, label: string) => {
  console.log(`${cond ? "  ✓" : "  ✗"} ${label}`);
  if (!cond) failures++;
};

/** Sign in like the browser would and return the cookie header @supabase/ssr produces. */
async function sessionCookie(email: string): Promise<string> {
  const jar = new Map<string, string>();
  const client = createServerClient<Database>(URL_, PUB, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`Sign-in failed for ${email}: ${error.message}`);
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
}

async function page(path: string, cookie: string) {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie }, redirect: "manual" });
  return { status: res.status, location: res.headers.get("location"), html: res.status === 200 ? await res.text() : "" };
}

async function main() {
  for (const v of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "SEED_USER_PASSWORD"]) {
    if (!process.env[v]) throw new Error(`Missing ${v}`);
  }

  console.log("RLS (direct, per role)");
  for (const role of ["admin", "dispatch", "sales", "management"] as const) {
    const db = createClient<Database>(URL_, PUB, { auth: { persistSession: false } });
    const { error } = await db.auth.signInWithPassword({ email: `${role}@example.com`, password: PASSWORD });
    ok(!error, `${role}: can sign in`);
    const { count } = await db.from("shipments").select("id", { count: "exact", head: true });
    ok((count ?? 0) > 0, `${role}: sees shipments (${count})`);
    const insert = await db.from("shipments").insert({
      order_no: "SMOKE-TEST", ship_to_name: "x", ship_to_address1: "x", ship_to_city: "x", ship_to_postal_code: "1", ship_to_country: "IN",
    }).select("id");
    const canWrite = role === "admin" || role === "dispatch";
    ok(canWrite ? !insert.error : !!insert.error, `${role}: ${canWrite ? "can" : "cannot"} create shipments`);
    if (!insert.error && insert.data?.[0]) await createClient<Database>(URL_, SECRET).from("shipments").delete().eq("id", insert.data[0].id);
    const cred = await db.from("couriers").select("credentials_encrypted").limit(1);
    ok(!!cred.error, `${role}: cannot read courier credentials`);
  }
  const anon = createClient<Database>(URL_, PUB, { auth: { persistSession: false } });
  const anonRead = await anon.from("shipments").select("id").limit(1);
  ok(!!anonRead.error || (anonRead.data ?? []).length === 0, "anonymous visitor: sees no shipments");

  console.log("\nTracking refresh via ingest (secret key)");
  const admin = createClient<Database>(URL_, SECRET, { auth: { persistSession: false } });
  const { data: target } = await admin
    .from("shipments").select("id, awb, current_status").like("order_no", "DEMO-%")
    .in("current_status", ["IN_TRANSIT", "AT_HUB", "PICKED_UP"]).limit(1).maybeSingle();
  if (target) {
    const outcome = await refreshShipmentTracking(admin, target.id);
    ok(true, `refreshed ${target.awb}: ${outcome.inserted} new events, status ${outcome.previousStatus} → ${outcome.state.current_status}`);
  } else {
    console.log("  (no in-transit demo shipment to refresh)");
  }

  console.log(`\nPages at ${BASE}`);
  const adminCookie = await sessionCookie("admin@example.com");
  const dash = await page("/dashboard", adminCookie);
  ok(dash.status === 200 && dash.html.includes("Total shipments"), `admin /dashboard → ${dash.status}`);
  const list = await page("/shipments?status=DELIVERED", adminCookie);
  ok(list.status === 200 && list.html.includes("DEMO-"), `admin /shipments?status=DELIVERED → ${list.status}`);
  const search = await page("/shipments?q=DEMO-10007", adminCookie);
  ok(search.status === 200 && search.html.includes("DEMO-10007"), `admin search by order no → ${search.status}`);
  const { data: one } = await admin.from("shipments").select("id, awb").like("order_no", "DEMO-%").not("dispatched_at", "is", null).limit(1).single();
  const detail = await page(`/shipments/${one!.id}`, adminCookie);
  ok(detail.status === 200 && detail.html.includes("Tracking history") && detail.html.includes(one!.awb!), `admin shipment detail → ${detail.status}`);
  const track = await page(`/track?ref=${one!.awb}`, adminCookie);
  ok(track.status === 307 && track.location?.includes(one!.id), `track by AWB redirects to detail → ${track.status}`);
  const couriersAdmin = await page("/couriers", adminCookie);
  ok(couriersAdmin.status === 200, `admin /couriers → ${couriersAdmin.status}`);
  ok(
    couriersAdmin.html.includes("Connected") && couriersAdmin.html.includes("Available integrations"),
    "admin /couriers shows connection status and integrations",
  );

  const mgmtCookie = await sessionCookie("management@example.com");
  const mgmtCouriers = await page("/couriers", mgmtCookie);
  ok(mgmtCouriers.status === 307 && mgmtCouriers.location?.includes("/dashboard"), `management /couriers → redirected (${mgmtCouriers.status})`);
  const mgmtDetail = await page(`/shipments/${one!.id}`, mgmtCookie);
  ok(mgmtDetail.status === 200 && !mgmtDetail.html.includes("Refresh tracking"), "management: detail page without Refresh button");

  const signedOut = await page("/dashboard", "");
  ok(signedOut.status === 307 && signedOut.location?.includes("/login"), `signed out /dashboard → /login (${signedOut.status})`);

  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
