import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createTestDb, createUser } from "./harness";

let db: PGlite;
let admin: string;
let dispatch: string;
let sales: string;
let management: string;

const address = (name: string) =>
  `insert into public.pickup_addresses (name, contact_name, phone, address1, city, state, postal_code) values ('${name}', 'Ravi', '9876543210', 'Plot 4, Industrial Area', 'Roorkee', 'Uttarakhand', '247661') returning id`;

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@example.com", "admin");
  dispatch = await createUser(db, "dispatch@example.com", "dispatch");
  sales = await createUser(db, "sales@example.com", "sales");
  management = await createUser(db, "mgmt@example.com", "management");
}, 60_000);

describe("Send a Parcel tables", () => {
  it("test mode is on by default (bookings cost money: off only on purpose)", async () => {
    const r = await db.query<{ test_mode: boolean }>(`select test_mode from public.app_settings`);
    expect(r.rows[0]!.test_mode).toBe(true);
  });

  it("pickup addresses: admin writes, everyone on staff reads; one default; PIN and GSTIN checked", async () => {
    await asUser(db, admin, () => db.query(address("Roorkee WH")));
    await expect(asUser(db, dispatch, () => db.query(address("By dispatch")))).rejects.toThrow(/row-level security/);
    const seen = await asUser(db, management, () => db.query(`select name from public.pickup_addresses`));
    expect(seen.rows).toHaveLength(1);
    await expect(db.query(`insert into public.pickup_addresses (name, contact_name, phone, address1, city, state, postal_code) values ('Bad', 'x', '9876543210', 'Plot 4', 'c', 's', '2476')`)).rejects.toThrow(/postal_code/);
    await expect(db.query(`insert into public.pickup_addresses (name, contact_name, phone, address1, city, state, postal_code, gstin) values ('Bad2', 'x', '9876543210', 'Plot 4', 'c', 's', '247661', 'short')`)).rejects.toThrow(/gstin/);
    await db.query(`update public.pickup_addresses set is_default = true where name = 'Roorkee WH'`);
    const second = (await db.query<{ id: string }>(address("Saharanpur WH"))).rows[0]!.id;
    await expect(db.query(`update public.pickup_addresses set is_default = true where id = $1`, [second])).rejects.toThrow(/pickup_addresses_one_default/);
  });

  it("saved receivers: admin and dispatch save; sales and management only read", async () => {
    const ins = `insert into public.receivers (name, phone, address1, city, postal_code) values ('Asha', '9876543210', '12 MG Road', 'Delhi', '110001')`;
    await asUser(db, dispatch, () => db.query(ins));
    await expect(asUser(db, sales, () => db.query(ins.replace("Asha", "Bob")))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, management, () => db.query(ins.replace("Asha", "Cy")))).rejects.toThrow(/row-level security/);
    const read = await asUser(db, sales, () => db.query(`select name from public.receivers`));
    expect(read.rows).toHaveLength(1);
  });

  it("rate cards: admin only, one per courier", async () => {
    const courier = (await db.query<{ id: string }>(`select id from public.couriers where code = 'ekart'`)).rows[0]!.id;
    const ins = `insert into public.rate_cards (courier_id, slabs) values ($1, '[]'::jsonb)`;
    await expect(asUser(db, dispatch, () => db.query(ins, [courier]))).rejects.toThrow(/row-level security/);
    await asUser(db, admin, () => db.query(ins, [courier]));
    await expect(asUser(db, admin, () => db.query(ins, [courier]))).rejects.toThrow(/duplicate key/);
  });

  it("shipments carry the booking details", async () => {
    const courier = (await db.query<{ id: string }>(`select id from public.couriers where code = 'ekart'`)).rows[0]!.id;
    const pa = (await db.query<{ id: string }>(`select id from public.pickup_addresses where name = 'Roorkee WH'`)).rows[0]!.id;
    const s = await db.query<{ boxes: number; is_test: boolean }>(
      `insert into public.shipments (order_no, ship_to_country, courier_id, pickup_address_id, booking_price, booked_at, is_test, pickup_status) values ('SP-1', 'IN', $1, $2, 106.2, now(), true, 'REQUESTED') returning boxes, is_test`,
      [courier, pa],
    );
    expect(s.rows[0]).toEqual({ boxes: 1, is_test: true });
    await expect(db.query(`update public.shipments set pickup_status = 'MAYBE' where order_no = 'SP-1'`)).rejects.toThrow(/pickup_status/);
  });
});
