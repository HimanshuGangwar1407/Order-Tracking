import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asUser, createTestDb, createUser, MIGRATIONS_DIR } from "./harness";

let db: PGlite;
let admin: string;

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@example.com", "admin");
}, 60_000);

describe("webhook_events", () => {
  it("is only reachable with the service role (not by signed-in users)", async () => {
    await db.query(
      `insert into public.webhook_events (courier_code, signature_valid, raw_body, dedupe_key) values ('ekart', false, '{}', 'k1')`,
    );
    await expect(asUser(db, admin, () => db.query(`select * from public.webhook_events`))).rejects.toThrow(/permission denied/);
    await expect(
      asUser(db, admin, () =>
        db.query(`insert into public.webhook_events (courier_code, signature_valid, raw_body, dedupe_key) values ('x', true, '{}', 'k2')`),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("stores the same delivery only once", async () => {
    await expect(
      db.query(`insert into public.webhook_events (courier_code, signature_valid, raw_body, dedupe_key) values ('ekart', false, '{}', 'k1')`),
    ).rejects.toThrow(/duplicate key/);
  });
});

describe("cron + Ekart setup", () => {
  it("does not let app users trigger cron calls", async () => {
    await expect(asUser(db, admin, () => db.query(`select public.invoke_cron_route('poll-tracking')`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("switches a simulated Delhivery row to the real integration and nothing else", async () => {
    await db.query(
      `insert into public.couriers (code, name, adapter_key, settings, last_error, last_error_at)
       values ('delhivery', 'Delhivery', 'mock', '{"demo": true, "note": "simulated", "keep": 1}', 'old', now()),
              ('dtdc', 'DTDC', 'mock', '{"demo": true}', null, null)`,
    );
    const sql = readFileSync(join(MIGRATIONS_DIR, "20261130000002_delhivery_live.sql"), "utf8");
    await db.exec(sql);
    await db.exec(sql); // idempotent
    const res = await db.query(`select code, adapter_key, settings, last_error from public.couriers where code in ('delhivery', 'dtdc') order by code`);
    expect(res.rows).toEqual([
      { code: "delhivery", adapter_key: "delhivery", settings: { keep: 1 }, last_error: null },
      { code: "dtdc", adapter_key: "mock", settings: { demo: true }, last_error: null },
    ]);
  });

  it("adds Ekart as an enabled courier using the ekart adapter", async () => {
    const res = await db.query(`select code, name, adapter_key, is_enabled from public.couriers where code = 'ekart'`);
    expect(res.rows).toEqual([{ code: "ekart", name: "Ekart", adapter_key: "ekart", is_enabled: true }]);
  });

  it("allows a shipment with just courier + tracking ID (address optional)", async () => {
    const res = await db.query<{ id: string }>(
      `insert into public.shipments (order_no, awb, ship_to_country, courier_id)
       values ('ORD-AWB-ONLY', 'AWBONLY123', 'IN', (select id from public.couriers where code = 'ekart')) returning id`,
    );
    expect(res.rows).toHaveLength(1);
    await expect(db.query(`insert into public.shipments (order_no, awb) values ('X', 'Y')`)).rejects.toThrow(/ship_to_country/);
  });

  it("adds Shipway as an enabled courier using the shipway adapter (idempotent)", async () => {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, "20261130000003_shipway_courier.sql"), "utf8"));
    const res = await db.query(`select code, name, adapter_key, is_enabled from public.couriers where code = 'shipway'`);
    expect(res.rows).toEqual([{ code: "shipway", name: "Shipway", adapter_key: "shipway", is_enabled: true }]);
  });
});
