import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createTestDb, createUser } from "./harness";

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

  it("adds Ekart as an enabled courier using the ekart adapter", async () => {
    const res = await db.query(`select code, name, adapter_key, is_enabled from public.couriers where code = 'ekart'`);
    expect(res.rows).toEqual([{ code: "ekart", name: "Ekart", adapter_key: "ekart", is_enabled: true }]);
  });
});
