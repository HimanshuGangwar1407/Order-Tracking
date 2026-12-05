/**
 * Click-through check of every page, as an Admin and as a view-only Management user.
 *   npm run dev                        (in one terminal)
 *   npm run check:pages                (BASE_URL defaults to http://localhost:3000)
 *
 * Creates two temporary users, opens every page (and any extra paths given as arguments), and
 * fails on HTTP errors, Next.js error pages, leftover placeholder text, or pages Management
 * shouldn't reach. Deletes the temporary users afterwards. Changes no business data.
 */
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "../src/lib/supabase/database.types";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUB = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const SECRET = process.env.SUPABASE_SECRET_KEY!;
const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const RUN = randomBytes(4).toString("hex");
const PASSWORD = `Pages-${randomBytes(12).toString("base64url")}`;

/** Pages every signed-in user can open. */
const ALL_PAGES = ["/dashboard", "/shipments", "/track", "/exceptions", "/trace", "/cod-remittance", "/cod-remittance?tab=remittances", "/cod-remittance?tab=pending", "/cod-remittance?tab=reconciliation", "/cod-returns", "/reports", "/send", "/analytics", "/analytics?preset=today", "/analytics?preset=7d&grain=day", "/analytics?preset=this_month&payment=COD", "/analytics?preset=last_month&status=RTO", "/analytics?channel=WEBSITE&costdate=order", "/analytics?channel=DIRECT&show=address", "/analytics/data-check", "/analytics/data-check?tab=matched", "/analytics/data-check?tab=fulfilled", "/analytics/data-check?tab=duplicates", "/analytics?preset=custom&from=2026-10-01&to=2026-12-04&grain=month", "/shipments?carrier=Delhivery", "/shopify-orders", "/shopify-orders?status=all&payment=COD", "/send?shopify_order=00000000-0000-4000-8000-000000000000"];
/** Admin-only pages (Management is redirected to /dashboard). */
const ADMIN_PAGES = ["/send/bulk", "/settings/pickup-addresses", "/analytics/import", "/analytics/products", "/analytics/sync", "/shipments/new", "/cod-remittance/upload", "/cod-remittance/bank", "/couriers", "/notifications", "/settings", "/users", "/settings/integrations/shopify", "/settings/boxes"];
/** Management can read these too. */
const AUDIT_PAGES = ["/audit"];

/** Extra downloads checked as admin: [path, content-type pattern]. */
const DOWNLOADS: [string, RegExp][] = [
  ["/api/exports/trace?q=NUT-MULTI&format=xlsx", /spreadsheetml/],
  ["/api/exports/trace?q=B26&format=pdf", /application\/pdf/],
  ["/api/exports/report?type=sla&format=xlsx&from=2026-09-01&to=2026-12-31", /spreadsheetml/],
  ["/api/exports/report?type=cod&format=pdf&from=2026-09-01&to=2026-12-31", /application\/pdf/],
  ["/api/exports/report?type=courier&format=csv", /text\/csv/],
  ["/api/exports/report?type=analytics_monthly&format=pdf&from=2026-04-01&to=2026-12-31", /application\/pdf/],
  ["/api/exports/analytics?view=all&format=xlsx", /spreadsheetml/],
  ["/api/exports/analytics?view=orders&format=csv", /text\/csv/],
  ["/api/exports/analytics?view=couriers&format=pdf", /application\/pdf/],
  ["/api/exports/report?type=cod_remittances&format=xlsx&from=2026-09-01&to=2026-12-31", /spreadsheetml/],
  ["/api/exports/report?type=cod&format=csv&from=2026-09-01&to=2026-12-31", /text\/csv/],
];

const PLACEHOLDER = /coming soon|\bPhase \d\b|Your Company|lorem ipsum/i;
const ERROR_PAGE = /Application error|Internal Server Error|This page could not be found|Unhandled Runtime Error|This page couldn.t be loaded/i;

let failures = 0;
const ok = (cond: unknown, label: string) => {
  console.log(`${cond ? "  ✓" : "  ✗"} ${label}`);
  if (!cond) failures++;
};

const admin = createClient<Database>(URL_, SECRET, { auth: { persistSession: false, autoRefreshToken: false } });
const users: string[] = [];

async function createUser(role: "admin" | "management"): Promise<string> {
  const email = `pages-${RUN}-${role}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, app_metadata: { role }, user_metadata: { full_name: `Page check ${role}` } });
  if (error || !data.user) throw new Error(`create ${role}: ${error?.message}`);
  users.push(data.user.id);
  await admin.from("profiles").update({ role, is_active: true }).eq("id", data.user.id);
  return email;
}

async function cookieFor(email: string): Promise<string> {
  const jar = new Map<string, string>();
  const client = createServerClient<Database>(URL_, PUB, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign-in ${email}: ${error.message}`);
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
}

async function open(path: string, cookie: string) {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie }, redirect: "manual" });
  const html = res.status === 200 ? await res.text() : "";
  // Pages stream (they have a loading state), so a server redirect can arrive as a 200 with a
  // refresh meta tag instead of a 307: treat both as a redirect.
  const streamed = html.match(/http-equiv="refresh" content="\d+;\s*url=([^"]+)"/i);
  if (streamed) return { status: 307, location: streamed[1]!.replace(/&amp;/g, "&"), html: "" };
  return { status: res.status, location: res.headers.get("location") ?? "", html };
}

function visible(html: string): string {
  // Ignore script payloads (RSC data) so only rendered text is checked for placeholders.
  return html.replace(/<script[\s\S]*?<\/script>/g, " ");
}

async function main() {
  for (const v of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"]) {
    if (!process.env[v]) throw new Error(`Missing ${v} in .env.local`);
  }
  // Git Bash on Windows rewrites "/path" arguments to "C:/Program Files/Git/path": undo that.
  const extra = process.argv
    .slice(2)
    .map((a) => a.replace(/^[A-Za-z]:\/Program Files\/Git(?=\/)/, ""))
    .filter((a) => a.startsWith("/"));
  const adminCookie = await cookieFor(await createUser("admin"));
  const mgmtCookie = await cookieFor(await createUser("management"));

  console.log(`\nAdmin at ${BASE}`);
  for (const path of [...ALL_PAGES, ...ADMIN_PAGES, ...AUDIT_PAGES, ...extra]) {
    const r = await open(path, adminCookie);
    const text = visible(r.html);
    ok(r.status === 200 && !ERROR_PAGE.test(text) && !PLACEHOLDER.test(text), `${path} → ${r.status}${PLACEHOLDER.test(text) ? " (placeholder text)" : ""}${ERROR_PAGE.test(text) ? " (error page)" : ""}`);
  }

  console.log(`\nDownloads (admin)`);
  const { data: one } = await admin.from("shipments").select("id").not("awb", "is", null).limit(1).maybeSingle();
  const downloads: [string, RegExp][] = [
    ["/api/exports/shipments?format=xlsx", /spreadsheetml/],
    ["/api/exports/shipments?format=csv&status=DELIVERED", /text\/csv/],
    ["/api/exports/shipments?format=pdf&payment=COD", /application\/pdf/],
    ["/api/templates/shipments?format=xlsx", /spreadsheetml/],
    ["/api/templates/shipments?format=csv", /text\/csv/],
    ...(one ? ([[`/api/shipments/${one.id}/label`, /application\/pdf/]] as [string, RegExp][]) : []),
    ...DOWNLOADS,
  ];
  for (const [path, type] of downloads) {
    const res = await fetch(`${BASE}${path}`, { headers: { cookie: adminCookie } });
    const ct = res.headers.get("content-type") ?? "";
    const size = (await res.arrayBuffer()).byteLength;
    ok(res.status === 200 && type.test(ct) && size > 20, `${path} → ${res.status} ${ct.split(";")[0]} ${size} bytes`);
  }

  console.log(`\nPublic tracking page (signed out)`);
  const { data: pub } = await admin
    .from("shipments")
    .select("awb, public_token, ship_to_name, ship_to_phone, ship_to_address1")
    .not("awb", "is", null)
    .not("ship_to_name", "is", null)
    .not("ship_to_phone", "is", null)
    .limit(1)
    .maybeSingle();
  if (pub) {
    for (const ref of [pub.public_token, pub.awb!]) {
      const r = await open(`/track/${encodeURIComponent(ref)}`, "");
      const leaks = [pub.ship_to_name, pub.ship_to_phone, pub.ship_to_address1].filter((v): v is string => Boolean(v) && r.html.includes(v!));
      ok(r.status === 200 && r.html.includes(pub.awb!) && leaks.length === 0, `/track/${ref.slice(0, 8)}… → ${r.status}${leaks.length ? ` LEAKS ${leaks.join(", ")}` : ", no personal data"}`);
    }
  }
  const unknown = await open("/track/NOSUCHAWB000", "");
  ok(unknown.status === 200 && /couldn.t find/i.test(unknown.html), `/track/<unknown> → friendly not-found (${unknown.status})`);
  const internal = await open("/track", "");
  ok(internal.status === 307, `/track (internal search) needs sign-in → ${internal.status}`);

  console.log(`\nManagement (view only) at ${BASE}`);
  for (const path of [...ALL_PAGES, ...AUDIT_PAGES]) {
    const r = await open(path, mgmtCookie);
    ok(r.status === 200 && !ERROR_PAGE.test(visible(r.html)), `${path} → ${r.status}`);
  }
  for (const path of ADMIN_PAGES) {
    const r = await open(path, mgmtCookie);
    ok(r.status === 307 && r.location.includes("/dashboard"), `${path} → redirected (${r.status})`);
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    failures++;
  })
  .finally(async () => {
    for (const id of users) {
      await admin.from("audit_log").delete().eq("actor_id", id);
      await admin.auth.admin.deleteUser(id);
    }
    console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll page checks passed");
    process.exit(failures ? 1 : 0);
  });
