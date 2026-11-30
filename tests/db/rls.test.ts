import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createTestDb, createUser } from "./harness";

let db: PGlite;
const ids: Record<string, string> = {};
let courierId: string;
let shipmentId: string;

beforeAll(async () => {
  db = await createTestDb();
  for (const role of ["admin", "dispatch", "sales", "management"]) {
    ids[role] = await createUser(db, `${role}@example.com`, role);
  }
  ids.norole = await createUser(db, "stranger@example.com");

  const c = await db.query<{ id: string }>(
    `insert into public.couriers (code, name, adapter_key, credentials_encrypted)
     values ('mock', 'Mock', 'mock', 'secret-ciphertext') returning id`,
  );
  courierId = c.rows[0].id;
  const s = await db.query<{ id: string }>(
    `insert into public.shipments (order_no, ship_to_name, ship_to_address1, ship_to_city, ship_to_postal_code,
                                   ship_to_country, courier_id, awb)
     values ('SO-1', 'Asha', '1 Road', 'Delhi', '110001', 'IN', $1, 'MCK1') returning id`,
    [courierId],
  );
  shipmentId = s.rows[0].id;
}, 60_000);

const count = async (sql: string, params: unknown[] = []) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from (${sql}) q`, params)).rows[0].n;

const insertShipment = (orderNo: string) =>
  db.query(
    `insert into public.shipments (order_no, ship_to_name, ship_to_address1, ship_to_city, ship_to_postal_code, ship_to_country)
     values ($1, 'B', '2 Road', 'Pune', '411001', 'IN')`,
    [orderNo],
  );

describe("profiles", () => {
  it("creates active profiles for users invited with a valid role", async () => {
    const res = await db.query<{ role: string; is_active: boolean }>(`select role, is_active from public.profiles where id = $1`, [ids.dispatch]);
    expect(res.rows[0]).toEqual({ role: "dispatch", is_active: true });
  });

  it("creates an inactive profile when no role was given", async () => {
    const res = await db.query<{ is_active: boolean }>(`select is_active from public.profiles where id = $1`, [ids.norole]);
    expect(res.rows[0].is_active).toBe(false);
  });

  it("does not let a non-admin change their own role", async () => {
    await asUser(db, ids.sales, () => db.query(`update public.profiles set role = 'admin' where id = $1`, [ids.sales]));
    const res = await db.query<{ role: string }>(`select role from public.profiles where id = $1`, [ids.sales]);
    expect(res.rows[0].role).toBe("sales");
  });
});

describe("shipments RLS", () => {
  it.each(["admin", "dispatch", "sales", "management"])("%s can read shipments", async (role) => {
    expect(await asUser(db, ids[role], () => count(`select * from public.shipments`))).toBeGreaterThan(0);
  });

  it("inactive users and anonymous visitors see nothing", async () => {
    expect(await asUser(db, ids.norole, () => count(`select * from public.shipments`))).toBe(0);
    await expect(asUser(db, null, () => count(`select * from public.shipments`))).rejects.toThrow(/permission denied/);
  });

  it("dispatch can create shipments; sales and management cannot", async () => {
    await asUser(db, ids.dispatch, () => insertShipment("SO-D"));
    await expect(asUser(db, ids.sales, () => insertShipment("SO-S"))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, ids.management, () => insertShipment("SO-M"))).rejects.toThrow(/row-level security/);
  });

  it("only admin can delete", async () => {
    await asUser(db, ids.dispatch, () => db.query(`delete from public.shipments where order_no = 'SO-D'`));
    expect(await count(`select * from public.shipments where order_no = 'SO-D'`)).toBe(1);
    await asUser(db, ids.admin, () => db.query(`delete from public.shipments where order_no = 'SO-D'`));
    expect(await count(`select * from public.shipments where order_no = 'SO-D'`)).toBe(0);
  });

  it("users may only insert MANUAL tracking events", async () => {
    const insert = (source: string) =>
      db.query(
        `insert into public.tracking_events (shipment_id, status, raw_status, occurred_at, source, dedupe_hash)
         values ($1, 'IN_TRANSIT', 'x', now(), $2, md5(random()::text))`,
        [shipmentId, source],
      );
    await asUser(db, ids.dispatch, () => insert("MANUAL"));
    await expect(asUser(db, ids.dispatch, () => insert("POLL"))).rejects.toThrow(/row-level security/);
  });
});

describe("dashboard summary", () => {
  it("aggregates by status for staff and returns nothing for inactive users", async () => {
    const rows = await asUser(db, ids.management, () =>
      db.query<{ status: string; total: number }>(`select status, total::int from public.shipment_status_summary()`),
    );
    expect(rows.rows.find((r) => r.status === "CREATED")?.total).toBeGreaterThan(0);
    const none = await asUser(db, ids.norole, () => db.query(`select * from public.shipment_status_summary()`));
    expect(none.rows).toHaveLength(0);
  });
});

describe("couriers credential protection", () => {
  it("staff can read courier metadata but never credentials", async () => {
    expect(await asUser(db, ids.admin, () => count(`select id, name from public.couriers where id = $1`, [courierId]))).toBe(1);
    await expect(asUser(db, ids.admin, () => db.query(`select credentials_encrypted from public.couriers`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("only admin can enable/disable couriers", async () => {
    await asUser(db, ids.dispatch, () => db.query(`update public.couriers set is_enabled = true where id = $1`, [courierId]));
    expect((await db.query<{ is_enabled: boolean }>(`select is_enabled from public.couriers where id = $1`, [courierId])).rows[0].is_enabled).toBe(false);
    await asUser(db, ids.admin, () => db.query(`update public.couriers set is_enabled = true where id = $1`, [courierId]));
    expect((await db.query<{ is_enabled: boolean }>(`select is_enabled from public.couriers where id = $1`, [courierId])).rows[0].is_enabled).toBe(true);
  });
});

describe("audit trail", () => {
  it("records user changes with actor and diff, and redacts secrets", async () => {
    await asUser(db, ids.admin, () => db.query(`update public.shipments set invoice_no = 'INV-9' where id = $1`, [shipmentId]));
    const res = await db.query<{ actor_id: string; action: string; before: { invoice_no: string | null }; after: { invoice_no: string } }>(
      `select actor_id, action, before, after from public.audit_log where entity = 'shipments' and entity_id = $1 order by id desc limit 1`,
      [shipmentId],
    );
    expect(res.rows[0]).toMatchObject({ actor_id: ids.admin, action: "update", after: { invoice_no: "INV-9" } });
    expect(res.rows[0].before.invoice_no).toBeNull();

    const courierAudit = await db.query<{ after: Record<string, unknown> }>(
      `select after from public.audit_log where entity = 'couriers' order by id desc limit 1`,
    );
    expect(courierAudit.rows[0].after).not.toHaveProperty("credentials_encrypted");
  });

  it("does not audit system (secret-key) changes", async () => {
    const before = await count(`select * from public.audit_log`);
    await db.query(`update public.shipments set last_location = 'Somewhere' where id = $1`, [shipmentId]);
    expect(await count(`select * from public.audit_log`)).toBe(before);
  });

  it("audit log is readable by admin/management only", async () => {
    expect(await asUser(db, ids.management, () => count(`select * from public.audit_log`))).toBeGreaterThan(0);
    expect(await asUser(db, ids.dispatch, () => count(`select * from public.audit_log`))).toBe(0);
  });
});
