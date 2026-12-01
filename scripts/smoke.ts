/**
 * End-to-end smoke test against the configured Supabase project and a running app.
 *   npm run dev            (in one terminal)
 *   npm run smoke          (in another; BASE_URL defaults to http://localhost:3000)
 *
 * Creates its own temporary users (one per role), a temporary simulated courier and one shipment
 * on it, checks RLS, tracking refresh, the cron and webhook routes and real pages, then deletes
 * everything it created, even when a check fails. Real couriers are only called read-only:
 * Ekart, Delhivery and Shipway "test connection", plus tracking for EKART_SMOKE_TRACKING_ID /
 * DELHIVERY_SMOKE_AWB / SHIPWAY_SMOKE_AWB when you set them. Real courier rows are never touched.
 */
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "../src/lib/supabase/database.types";
import { createConfiguredAdapter } from "../src/lib/couriers/registry";
import { mapRawStatus } from "../src/lib/couriers/mapping";
import { ekartStatusMap } from "../src/lib/couriers/ekart/status-map";
import { delhiveryStatusMap } from "../src/lib/couriers/delhivery/status-map";
import { shipwayStatusMap } from "../src/lib/couriers/shipway/status-map";
import { refreshShipmentTracking } from "../src/server/tracking/ingest";
import { importShipway } from "../src/server/imports/shipway-orders";
import { addShipments } from "../src/server/shipments/add";
import { parseBulkShipments } from "../src/server/shipments/bulk";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUB = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const SECRET = process.env.SUPABASE_SECRET_KEY!;
const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const RUN = randomBytes(4).toString("hex");
const PASSWORD = `Smoke-${randomBytes(12).toString("base64url")}`;
const ROLES = ["admin", "dispatch", "sales", "management"] as const;
type Role = (typeof ROLES)[number];

let failures = 0;
const ok = (cond: unknown, label: string) => {
  console.log(`${cond ? "  ✓" : "  ✗"} ${label}`);
  if (!cond) failures++;
};

const admin = createClient<Database>(URL_, SECRET, { auth: { persistSession: false, autoRefreshToken: false } });
const created = { users: [] as string[], shipments: [] as string[], couriers: [] as string[], webhookKeys: [] as string[] };
const email = (role: Role) => `smoke-${RUN}-${role}@example.com`;

/** Sign in like the browser would and return the cookie header @supabase/ssr produces. */
async function sessionCookie(address: string): Promise<string> {
  const jar = new Map<string, string>();
  const client = createServerClient<Database>(URL_, PUB, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { error } = await client.auth.signInWithPassword({ email: address, password: PASSWORD });
  if (error) throw new Error(`Sign-in failed for ${address}: ${error.message}`);
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
}

async function page(path: string, cookie: string) {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie }, redirect: "manual" });
  const html = res.status === 200 ? await res.text() : "";
  // Streamed pages send a server redirect as a 200 with a refresh meta tag: treat it as a redirect.
  const streamed = html.match(/http-equiv="refresh" content="\d+;\s*url=([^"]+)"/i);
  if (streamed) return { status: 307, location: streamed[1]!.replace(/&amp;/g, "&"), html: "" };
  return { status: res.status, location: res.headers.get("location"), html };
}

async function setup() {
  for (const role of ROLES) {
    const { data, error } = await admin.auth.admin.createUser({
      email: email(role),
      password: PASSWORD,
      email_confirm: true,
      app_metadata: { role },
      user_metadata: { full_name: `Smoke ${role}` },
    });
    if (error || !data.user) throw new Error(`create ${role} user: ${error?.message}`);
    created.users.push(data.user.id);
    await admin.from("profiles").update({ role, is_active: true }).eq("id", data.user.id);
  }
  // A throwaway simulated courier, so the test never calls a real courier with a fake AWB.
  const { data: courier, error: courierError } = await admin
    .from("couriers")
    .insert({ code: `smoke_${RUN}`, name: `Smoke test ${RUN}`, adapter_key: "mock", is_enabled: true })
    .select("id")
    .single();
  if (courierError || !courier) throw new Error(`create courier: ${courierError?.message}`);
  created.couriers.push(courier.id);
  const { data: shipment, error } = await admin
    .from("shipments")
    .insert({
      order_no: `SMOKE-${RUN}`,
      ship_to_name: "Smoke Test",
      ship_to_address1: "1 Test Road",
      ship_to_city: "Delhi",
      ship_to_postal_code: "110001",
      ship_to_country: "IN",
      courier_id: courier.id,
      awb: `SMK${RUN.toUpperCase()}`,
      dispatched_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    })
    .select("id, awb")
    .single();
  if (error || !shipment) throw new Error(`create shipment: ${error?.message}`);
  created.shipments.push(shipment.id);
  return { shipment: shipment as { id: string; awb: string } };
}

async function cleanup() {
  if (created.shipments.length) await admin.from("shipments").delete().in("id", created.shipments);
  await admin.from("shipments").delete().like("order_no", `SMOKE-${RUN}%`);
  await admin.from("customers").delete().like("name", `Smoke ${RUN}%`);
  await admin.from("products").delete().like("sku", `SMK-SKU-${RUN}%`);
  if (created.couriers.length) await admin.from("couriers").delete().in("id", created.couriers);
  if (created.webhookKeys.length) await admin.from("webhook_events").delete().like("raw_body", `%smoke-${RUN}%`);
  if (created.users.length) await admin.from("audit_log").delete().in("actor_id", created.users);
  for (const id of created.users) await admin.auth.admin.deleteUser(id);
}

async function main() {
  for (const v of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"]) {
    if (!process.env[v]) throw new Error(`Missing ${v}`);
  }
  console.log(`Setup (run ${RUN}): temporary users and shipment`);
  const { shipment } = await setup();

  console.log("\nRLS (direct, per role)");
  for (const role of ROLES) {
    const db = createClient<Database>(URL_, PUB, { auth: { persistSession: false } });
    const { error } = await db.auth.signInWithPassword({ email: email(role), password: PASSWORD });
    ok(!error, `${role}: can sign in`);
    const { data: visible } = await db.from("shipments").select("id").eq("id", shipment.id);
    ok((visible ?? []).length === 1, `${role}: sees shipments`);
    const insert = await db
      .from("shipments")
      .insert({ order_no: `SMOKE-${RUN}-${role}`, ship_to_name: "x", ship_to_address1: "x", ship_to_city: "x", ship_to_postal_code: "1", ship_to_country: "IN" })
      .select("id");
    const canWrite = role === "admin" || role === "dispatch";
    ok(canWrite ? !insert.error : !!insert.error, `${role}: ${canWrite ? "can" : "cannot"} create shipments`);
    const cred = await db.from("couriers").select("credentials_encrypted").limit(1);
    ok(!!cred.error, `${role}: cannot read courier credentials`);
    const hooks = await db.from("webhook_events").select("id").limit(1);
    ok(!!hooks.error || (hooks.data ?? []).length === 0, `${role}: cannot read webhook events`);
  }
  const anon = createClient<Database>(URL_, PUB, { auth: { persistSession: false } });
  const anonRead = await anon.from("shipments").select("id").limit(1);
  ok(!!anonRead.error || (anonRead.data ?? []).length === 0, "anonymous visitor: sees no shipments");

  console.log("\nTracking refresh through ingest (temporary simulated courier)");
  const outcome = await refreshShipmentTracking(admin, shipment.id);
  ok(outcome.inserted > 0, `refreshed ${shipment.awb}: ${outcome.inserted} events, status ${outcome.previousStatus} → ${outcome.state.current_status}`);

  console.log("\nDelhivery (live, read-only)");
  try {
    const delhivery = createConfiguredAdapter("delhivery", {});
    const test = await delhivery.testConnection();
    ok(test.ok, `Delhivery test connection: ${test.message}`);
    const awb = process.env.DELHIVERY_SMOKE_AWB?.trim();
    if (awb) {
      const result = await delhivery.getTracking({ awb });
      const latest = result.events.at(-1);
      ok(result.events.length > 0, `Delhivery tracking ${awb}: latest "${latest?.rawCode}" → ${latest ? mapRawStatus(delhiveryStatusMap, latest) ?? "UNMAPPED" : "-"}`);
    } else {
      console.log("  (set DELHIVERY_SMOKE_AWB to also track a real Delhivery shipment)");
    }
  } catch (e) {
    ok(false, `Delhivery: ${e instanceof Error ? e.message : e}`);
  }
  const { data: dlRow } = await admin.from("couriers").select("adapter_key").eq("code", "delhivery").single();
  ok(dlRow?.adapter_key === "delhivery", `Delhivery courier uses the real integration (adapter_key = ${dlRow?.adapter_key})`);

  console.log("\nEkart (live, read-only)");
  try {
    const ekart = createConfiguredAdapter("ekart", {});
    const test = await ekart.testConnection();
    ok(test.ok, `Ekart test connection: ${test.message}`);
    const trackingId = process.env.EKART_SMOKE_TRACKING_ID?.trim();
    if (trackingId) {
      const result = await ekart.getTracking({ awb: trackingId });
      const latest = result.events.at(-1);
      ok(result.events.length > 0, `Ekart tracking ${trackingId}: ${result.events.length} events, latest "${latest?.rawStatus}" → ${latest ? mapRawStatus(ekartStatusMap, latest) ?? "UNMAPPED" : "-"}`);
    } else {
      console.log("  (set EKART_SMOKE_TRACKING_ID to also track a real Ekart shipment)");
    }
  } catch (e) {
    ok(false, `Ekart: ${e instanceof Error ? e.message : e}`);
  }

  console.log("\nShipway (live, read-only)");
  try {
    const shipway = createConfiguredAdapter("shipway", {});
    const test = await shipway.testConnection();
    ok(test.ok, `Shipway test connection: ${test.message}`);
    const awb = process.env.SHIPWAY_SMOKE_AWB?.trim();
    if (awb) {
      const result = await shipway.getTracking({ awb });
      const status = result.events.find((e) => e.rawCode);
      ok(result.events.length > 0, `Shipway tracking ${awb}: ${result.events.length} events, status "${status?.rawCode}" → ${status ? mapRawStatus(shipwayStatusMap, status) ?? "UNMAPPED" : "-"}`);
    } else {
      console.log("  (set SHIPWAY_SMOKE_AWB to also track a real Shipway shipment)");
    }
  } catch (e) {
    ok(false, `Shipway: ${e instanceof Error ? e.message : e}`);
  }

  console.log("\nAdd shipments by tracking ID (temporary simulated courier)");
  {
    const smokeCourier = { id: created.couriers[0]!, code: `smoke_${RUN}`, name: `Smoke test ${RUN}` };
    const text = `AWB\tOrder No\tCity\nSMKADD${RUN.toUpperCase()}\tSMOKE-${RUN}-ADD\tPune\n`;
    const parsed = parseBulkShipments(text, [smokeCourier], smokeCourier.id);
    ok(parsed.rows.length === 1 && parsed.rows[0]!.errors.length === 0, `pasted row parsed (${parsed.rows[0]?.awb})`);
    const first = await addShipments(admin, admin, parsed.rows, created.users[0]!);
    const again = await addShipments(admin, admin, parsed.rows, created.users[0]!);
    ok(first.added === 1 && first.tracked === 1 && again.added === 0 && again.existing === 1, `added ${first.added}, tracked ${first.tracked}; re-adding finds ${again.existing} existing`);
    const { data: added } = await admin.from("shipments").select("ship_to_name, ship_to_city, ship_to_address1").eq("order_no", `SMOKE-${RUN}-ADD`).maybeSingle();
    ok(added && added.ship_to_name === null && added.ship_to_address1 === null && added.ship_to_city === "Pune", "shipment saved without an address (name/address empty, city from the sheet)");
  }

  console.log("\nShipway order import (fake Shipway response, real database)");
  if (process.env.SHIPWAY_API_TOKEN && process.env.SHIPWAY_BASE_URL) {
    const fakeOrder = {
      order_id: `SMOKE-${RUN}-SW`,
      tracking_number: `SMKSW${RUN}`,
      payment_method: "COD",
      order_total: "499.00",
      s_firstname: `Smoke ${RUN}`,
      s_lastname: "Test",
      s_address: "1 Test Street",
      s_city: "Delhi",
      s_zipcode: "110001",
      s_country: "IN",
      weight: "500",
      products: [{ product: "Smoke item", product_code: `SMK-SKU-${RUN}`, product_quantity: "2" }],
    };
    const fakeFetch = (async () => Response.json({ success: 1, error: "", message: [fakeOrder] })) as typeof fetch;
    const smokeEnv = { ...process.env, SHIPWAY_USERNAME: "smoke@example.com", SHIPWAY_PASSWORD: "smoke-licence-key", SHIPWAY_API_TOKEN: "" };
    const opts = { fetch: fakeFetch, env: smokeEnv as NodeJS.ProcessEnv, backfill: false, persistState: false };
    const first = await importShipway(admin, opts);
    const second = await importShipway(admin, opts);
    ok(first.imported === 1 && second.imported === 0 && second.updated === 1, `import is idempotent (first: ${first.imported} new, second: ${second.updated} existing)`);
    const { data: imported } = await admin
      .from("shipments")
      .select("awb, payment_type, cod_amount, weight_kg, next_poll_at, courier:couriers(code), items:shipment_items(sku, qty)")
      .eq("order_no", `SMOKE-${RUN}-SW`)
      .maybeSingle();
    ok(
      imported?.courier?.code === "shipway" && imported.payment_type === "COD" && Number(imported.weight_kg) === 0.5 && imported.items.length === 1 && !!imported.next_poll_at,
      `imported shipment: courier ${imported?.courier?.code}, ${imported?.payment_type}, ${imported?.weight_kg} kg, ${imported?.items.length} item(s), queued for tracking`,
    );
    // Its AWB is fake: keep the real poll (below, and pg_cron) from asking Shipway about it.
    await admin.from("shipments").update({ next_poll_at: "2999-01-01T00:00:00Z" }).eq("order_no", `SMOKE-${RUN}-SW`);
  } else {
    console.log("  (Shipway not configured locally: skipped)");
  }

  console.log(`\nRoutes at ${BASE}`);
  const cronNoSecret = await fetch(`${BASE}/api/cron/poll-tracking`, { method: "POST" });
  ok(cronNoSecret.status === 401, `cron without secret → ${cronNoSecret.status}`);
  if (process.env.CRON_SECRET) {
    const cron = await fetch(`${BASE}/api/cron/poll-tracking`, { method: "POST", headers: { "x-cron-secret": process.env.CRON_SECRET } });
    const body = (await cron.json().catch(() => ({}))) as { due?: number; processed?: number };
    ok(cron.status === 200, `cron poll-tracking → ${cron.status} (due ${body.due}, processed ${body.processed})`);
    const sync = await fetch(`${BASE}/api/cron/sync-shipway-orders`, { method: "POST", headers: { "x-cron-secret": process.env.CRON_SECRET } });
    const syncBody = (await sync.json().catch(() => ({}))) as { configured?: boolean; seen?: number; imported?: number };
    ok(sync.status === 200 && syncBody.configured === true, `cron sync-shipway-orders → ${sync.status} (configured ${syncBody.configured}, seen ${syncBody.seen}, imported ${syncBody.imported})`);
    const syncNoSecret = await fetch(`${BASE}/api/cron/sync-shipway-orders`, { method: "POST" });
    ok(syncNoSecret.status === 401, `sync-shipway-orders without secret → ${syncNoSecret.status}`);
  }
  const hookBody = JSON.stringify({ id: `smoke-${RUN}`, status: "In Transit", ctime: Date.now(), desc: "smoke" });
  created.webhookKeys.push(RUN);
  const hook = await fetch(`${BASE}/api/webhooks/ekart`, { method: "POST", headers: { "content-type": "application/json" }, body: hookBody });
  ok(hook.status === 202, `unverified Ekart webhook stored, not applied → ${hook.status}`);
  const { data: storedHook } = await admin
    .from("webhook_events")
    .select("signature_valid, updates_applied, processed_at")
    .like("raw_body", `%smoke-${RUN}%`)
    .maybeSingle();
  ok(
    storedHook && storedHook.signature_valid === false && storedHook.updates_applied === 0 && storedHook.processed_at,
    "unverified webhook stored for inspection, 0 updates applied",
  );
  // Shipway: verified by the token in the callback URL. Runs after the Ekart check above (which
  // expects exactly one smoke-<run> row); the AWB matches no shipment, so nothing is applied.
  const { data: swRow } = await admin.from("couriers").select("adapter_key").eq("code", "shipway").maybeSingle();
  if (swRow) {
    const swBody = JSON.stringify({ awbno: `smoke-${RUN}`, current_status: "INT", status_time: "2026-01-01 10:00:00" });
    const swBad = await fetch(`${BASE}/api/webhooks/shipway?token=wrong-${RUN}`, { method: "POST", headers: { "content-type": "application/json" }, body: swBody });
    ok(swBad.status === 401, `Shipway webhook with a wrong token rejected → ${swBad.status}`);
    const secret = process.env.SHIPWAY_WEBHOOK_SECRET;
    if (secret) {
      const swGood = await fetch(`${BASE}/api/webhooks/shipway?token=${encodeURIComponent(secret)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ awbno: `smoke-${RUN}-ok`, current_status: "INT", status_time: "2026-01-01 10:00:00" }),
      });
      const body = (await swGood.json().catch(() => ({}))) as { applied?: number };
      ok(swGood.status === 200 && body.applied === 0, `Shipway webhook with the right token accepted → ${swGood.status} (applied ${body.applied})`);
    }
  } else {
    console.log("  (no Shipway courier row yet: apply migration 20261130000003 to check its webhook)");
  }
  const unknown = await fetch(`${BASE}/api/webhooks/nope`, { method: "POST", body: "{}" });
  ok(unknown.status === 404, `webhook for unknown courier → ${unknown.status}`);

  console.log(`\nPages at ${BASE}`);
  const adminCookie = await sessionCookie(email("admin"));
  const dash = await page("/dashboard", adminCookie);
  ok(dash.status === 200 && dash.html.includes("Total shipments"), `admin /dashboard → ${dash.status}`);
  const search = await page(`/shipments?q=SMOKE-${RUN}`, adminCookie);
  ok(search.status === 200 && search.html.includes(`SMOKE-${RUN}`), `admin search by order no → ${search.status}`);
  const detail = await page(`/shipments/${shipment.id}`, adminCookie);
  ok(detail.status === 200 && detail.html.includes("Tracking history") && detail.html.includes(shipment.awb), `admin shipment detail → ${detail.status}`);
  const track = await page(`/track?ref=${shipment.awb}`, adminCookie);
  ok(track.status === 307 && track.location?.includes(shipment.id), `track by AWB redirects to detail → ${track.status}`);
  const couriers = await page("/couriers", adminCookie);
  ok(couriers.status === 200, `admin /couriers → ${couriers.status}`);
  for (const text of ["Ekart", "Delhivery", "Test connection", "Last sync", "EKART_CLIENT_ID"]) {
    ok(couriers.html.includes(text), `/couriers shows "${text}"`);
  }
  ok(!/EKART_PASSWORD=|s3cret/.test(couriers.html) && !couriers.html.includes(process.env.EKART_PASSWORD ?? "\u0000"), "/couriers never shows credential values");

  const addPage = await page("/shipments/new", adminCookie);
  ok(addPage.status === 200 && addPage.html.includes("Create shipment") && addPage.html.includes("Delhivery"), `admin /shipments/new → ${addPage.status}`);
  const list = await page("/shipments", adminCookie);
  ok(list.html.includes("/shipments/new"), "shipments list links to Add shipments");

  const mgmtCookie = await sessionCookie(email("management"));
  const mgmtAdd = await page("/shipments/new", mgmtCookie);
  ok(mgmtAdd.status === 307 && mgmtAdd.location?.includes("/dashboard"), `management /shipments/new → redirected (${mgmtAdd.status})`);
  const mgmtCouriers = await page("/couriers", mgmtCookie);
  ok(mgmtCouriers.status === 307 && mgmtCouriers.location?.includes("/dashboard"), `management /couriers → redirected (${mgmtCouriers.status})`);
  const mgmtDetail = await page(`/shipments/${shipment.id}`, mgmtCookie);
  ok(mgmtDetail.status === 200 && !mgmtDetail.html.includes("Refresh tracking"), "management: detail page without Refresh button");

  const signedOut = await page("/dashboard", "");
  ok(signedOut.status === 307 && signedOut.location?.includes("/login"), `signed out /dashboard → /login (${signedOut.status})`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    failures++;
  })
  .finally(async () => {
    await cleanup().catch((e) => console.error("cleanup failed:", e instanceof Error ? e.message : e));
    console.log("\nCleaned up temporary users, shipment and webhook events.");
    console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
    process.exit(failures ? 1 : 0);
  });
