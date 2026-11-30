/**
 * Demo data for a DEVELOPMENT Supabase project.  Usage: npm run db:seed
 *
 * Idempotent: re-running replaces previous demo shipments (order numbers DEMO-*), demo
 * customers (@example.com) and keeps users/couriers/products (upserted).
 * Tracking history is produced by the mock courier and stored through the real ingest code.
 */
import { createClient } from "@supabase/supabase-js";
import type { Database, TablesInsert } from "../src/lib/supabase/database.types";
import { journeySoFar, mockEdd } from "../src/lib/couriers/mock/journey";
import { createRng } from "../src/lib/couriers/mock/rng";
import { ingestTrackingResult } from "../src/server/tracking/ingest";
import {
  COMPANIES,
  DEMO_COURIERS,
  DEMO_PRODUCTS,
  DEMO_USERS,
  DOMESTIC_PLACES,
  FIRST_NAMES,
  INTERNATIONAL_PLACES,
  LAST_NAMES,
  STREETS,
  type DemoPlace,
} from "./seed-data";

const SHIPMENT_COUNT = 160;

function env(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name} (set it in .env.local, see .env.example).`);
    process.exit(1);
  }
  return value;
}

async function main() {
  if (process.env.APP_ENV === "production") {
    console.error("Refusing to seed: APP_ENV=production.");
    process.exit(1);
  }
  const password = env("SEED_USER_PASSWORD");
  if (password.length < 10) {
    console.error("SEED_USER_PASSWORD must be at least 10 characters.");
    process.exit(1);
  }
  const db = createClient<Database>(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  /** Unwrap a Supabase `{ data, error }` result, failing loudly on error. */
  const check = <R extends { data: unknown; error: { message: string } | null }>(
    label: string,
    res: R,
  ): NonNullable<Extract<R, { error: null }>["data"]> => {
    if (res.error) throw new Error(`${label}: ${res.error.message}`);
    return res.data as NonNullable<Extract<R, { error: null }>["data"]>;
  };

  // ---------------------------------------------------------------- users
  console.log("• Users");
  const existing = check("list users", await db.auth.admin.listUsers({ page: 1, perPage: 1000 })).users;
  for (const u of DEMO_USERS) {
    const found = existing.find((e) => e.email === u.email);
    if (found) {
      check("update profile", await db.from("profiles").update({ role: u.role, is_active: true, full_name: u.fullName }).eq("id", found.id));
      console.log(`  ${u.email} (exists, role ${u.role})`);
    } else {
      check(
        `create ${u.email}`,
        await db.auth.admin.createUser({
          email: u.email,
          password,
          email_confirm: true,
          app_metadata: { role: u.role },
          user_metadata: { full_name: u.fullName },
        }),
      );
      console.log(`  ${u.email} (created, role ${u.role})`);
    }
  }

  // ---------------------------------------------------------------- settings, couriers, products
  console.log("• Settings, couriers, products");
  check("settings", await db.from("app_settings").update({ timezone: "Asia/Kolkata" }).eq("id", true));

  const courierRows = check(
    "couriers",
    await db
      .from("couriers")
      .upsert(
        DEMO_COURIERS.map((c) => ({
          code: c.code,
          name: c.name,
          adapter_key: "mock",
          is_enabled: true,
          settings: { demo: true, note: "Simulated by the mock adapter until real API credentials are added." },
        })),
        { onConflict: "code" },
      )
      .select("id, code"),
  );
  const courierId = new Map(courierRows.map((c) => [c.code, c.id]));

  const productRows = check(
    "products",
    await db.from("products").upsert([...DEMO_PRODUCTS], { onConflict: "sku" }).select("id, sku, name"),
  );

  // ---------------------------------------------------------------- clear previous demo data
  console.log("• Removing previous demo shipments and customers");
  check("delete shipments", await db.from("shipments").delete().like("order_no", "DEMO-%"));
  check("delete customers", await db.from("customers").delete().like("email", "%@example.com"));

  // ---------------------------------------------------------------- customers
  const rng = createRng("demo-seed-v1");
  const customers = check(
    "customers",
    await db
      .from("customers")
      .insert(
        Array.from({ length: 60 }, (_, i) => {
          const first = rng.pick(FIRST_NAMES);
          const last = rng.pick(LAST_NAMES);
          return {
            name: `${first} ${last}`,
            company: rng.pick(COMPANIES),
            email: `${first}.${last}.${i}`.toLowerCase().replace(/[^a-z0-9.]/g, "") + "@example.com",
            phone: null as string | null,
          };
        }),
      )
      .select("id, name, company, email"),
  );

  // ---------------------------------------------------------------- shipments
  console.log(`• ${SHIPMENT_COUNT} shipments`);
  const now = new Date();
  const batchesFor = (sku: string) => [1, 2, 3].map((n) => `${sku.split("-")[0]}-2610-${String(n).padStart(2, "0")}`);
  const currencyRate: Record<string, number> = { INR: 1, EUR: 0.011, GBP: 0.0095, AED: 0.044, USD: 0.012, SGD: 0.016 };

  const plans = Array.from({ length: SHIPMENT_COUNT }, (_, i) => {
    const domestic = rng.next() < 0.68;
    const place: DemoPlace = domestic ? rng.pick(DOMESTIC_PLACES) : rng.pick(INTERNATIONAL_PLACES);
    const courierChoices = DEMO_COURIERS.filter((c) => c.domestic === domestic && (c.code !== "aramex" || place.country === "AE" || rng.next() < 0.3));
    const courier = rng.pick(courierChoices.length ? courierChoices : DEMO_COURIERS.filter((c) => c.domestic === domestic));
    const customer = rng.pick(customers);
    const dispatched = rng.next() < 0.05 ? null : new Date(now.getTime() - rng.int(0, 35 * 24) * 3_600_000);
    const created = new Date((dispatched ?? now).getTime() - rng.int(2, 30) * 3_600_000);
    const isCod = domestic && rng.next() < 0.35;

    const lineCount = rng.int(1, 3);
    const items = Array.from({ length: lineCount }, () => {
      const product = rng.pick(productRows);
      return { product_id: product.id, sku: product.sku, name: product.name, batch_no: rng.pick(batchesFor(product.sku)), qty: rng.int(1, 6) };
    });
    const valueInr = items.reduce((sum, it) => sum + it.qty * rng.int(250, 2500), 0);
    const value = Math.round(valueInr * currencyRate[place.currency] * 100) / 100;
    const weight = Math.round(items.reduce((w, it) => w + it.qty * (0.2 + rng.next() * 0.8), 0) * 1000) / 1000;

    const row: TablesInsert<"shipments"> = {
      order_no: `DEMO-${String(10_000 + i)}`,
      invoice_no: rng.next() < 0.9 ? `INV-26-${String(50_000 + i)}` : null,
      customer_id: customer.id,
      ship_to_name: customer.name,
      ship_to_phone: `${place.phonePrefix}${String(rng.int(10_000_000, 99_999_999))}`,
      ship_to_email: customer.email,
      ship_to_address1: `${rng.int(1, 250)} ${rng.pick(STREETS)}`,
      ship_to_address2: customer.company,
      ship_to_city: place.city,
      ship_to_state: place.state,
      ship_to_postal_code: place.postal,
      ship_to_country: place.country,
      weight_kg: weight,
      length_cm: rng.int(15, 50),
      width_cm: rng.int(10, 40),
      height_cm: rng.int(5, 30),
      declared_value: value,
      currency: place.currency,
      payment_type: isCod ? "COD" : "PREPAID",
      cod_amount: isCod ? value : null,
      courier_id: courierId.get(courier.code)!,
      awb: `${courier.awbPrefix}${String(rng.int(100_000_000, 999_999_999))}${String(i).padStart(3, "0")}`,
      current_status: "CREATED",
      current_status_at: created.toISOString(),
      dispatched_at: dispatched?.toISOString() ?? null,
      edd: dispatched ? mockEdd(dispatched.toISOString(), place.country) : null,
      created_at: created.toISOString(),
    };
    return { row, items };
  });

  const inserted = check(
    "insert shipments",
    await db
      .from("shipments")
      .insert(plans.map((p) => p.row))
      .select("id, order_no, current_status, current_status_at, edd, awb, dispatched_at, ship_to_city, ship_to_country"),
  );
  const byOrder = new Map(inserted.map((s) => [s.order_no, s]));

  check(
    "insert items",
    await db.from("shipment_items").insert(plans.flatMap((p) => p.items.map((it) => ({ ...it, shipment_id: byOrder.get(p.row.order_no)!.id })))),
  );

  // ---------------------------------------------------------------- tracking history via ingest
  console.log("• Tracking history (mock courier → ingest)");
  let done = 0;
  let events = 0;
  const queue = inserted.filter((s) => s.dispatched_at && s.awb);
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const journey = journeySoFar(
        { awb: s.awb!, dispatchedAt: s.dispatched_at!, destination: { city: s.ship_to_city!, country: s.ship_to_country } },
        now,
      );
      const outcome = await ingestTrackingResult(db, s, "mock", { events: journey, edd: s.edd }, "SEED", now);
      events += outcome.inserted;
      if (++done % 25 === 0) console.log(`  ${done} shipments…`);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));

  const { data: summary } = await db.rpc("shipment_status_summary", {});
  console.log(`\n✓ Seeded ${inserted.length} shipments, ${events} tracking events.`);
  console.table((summary ?? []).map((r) => ({ status: r.status, total: Number(r.total), delayed: Number(r.delayed) })));
  console.log(`Sign in with any of: ${DEMO_USERS.map((u) => u.email).join(", ")} (password = SEED_USER_PASSWORD).`);
}

main().catch((error) => {
  console.error("\nSeed failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
