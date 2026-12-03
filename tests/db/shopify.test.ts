import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createTestDb, createUser } from "./harness";

let db: PGlite;
let admin: string;
let dispatch: string;
let sales: string;
let management: string;
let inactive: string;

const order = (shopifyId: number, name: string) =>
  db.query<{ id: string }>(
    `insert into public.shopify_orders (shopify_id, name, ordered_at, shopify_updated_at, payment_type, total, cod_amount, customer_name, phone, address1, city, state, postal_code)
     values ($1, $2, now(), now(), 'COD', 1447, 1447, 'Asha Rao', '9876543210', '12 MG Road', 'Bengaluru', 'Karnataka', '560001') returning id`,
    [shopifyId, name],
  );

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@example.com", "admin");
  dispatch = await createUser(db, "dispatch@example.com", "dispatch");
  sales = await createUser(db, "sales@example.com", "sales");
  management = await createUser(db, "mgmt@example.com", "management");
  inactive = await createUser(db, "nobody@example.com");
}, 60_000);

describe("Shopify tables", () => {
  it("orders: one row per Shopify order id; written by the server only", async () => {
    const id = (await order(5800000000001, "#1001")).rows[0]!.id;
    await db.query(`insert into public.shopify_order_items (order_id, shopify_line_id, product_title, sku, quantity, unit_price, unit_weight_kg) values ($1, 11, 'Dutchcal Gold', 'DCG-1L', 2, 599, 1.1)`, [id]);
    await expect(order(5800000000001, "#1001 again")).rejects.toThrow(/duplicate key/);
    await expect(db.query(`insert into public.shopify_orders (shopify_id, name, ordered_at, shopify_updated_at, payment_type) values (2, '#2', now(), now(), 'CARD')`)).rejects.toThrow(/payment_type/);
    for (const user of [admin, dispatch]) {
      await expect(asUser(db, user, () => db.query(`insert into public.shopify_orders (shopify_id, name, ordered_at, shopify_updated_at, payment_type) values (3, '#3', now(), now(), 'COD')`))).rejects.toThrow(/permission denied|row-level security/);
      await expect(asUser(db, user, () => db.query(`update public.shopify_orders set customer_name = 'x'`))).rejects.toThrow(/permission denied|row-level security/);
    }
  });

  it("customer data is visible to signed-in staff only: not to anonymous visitors or users without a role", async () => {
    for (const user of [admin, dispatch, sales, management]) {
      const r = await asUser(db, user, () => db.query<{ customer_name: string; phone: string }>(`select customer_name, phone from public.shopify_orders`));
      expect(r.rows).toEqual([{ customer_name: "Asha Rao", phone: "9876543210" }]);
      const items = await asUser(db, user, () => db.query(`select sku from public.shopify_order_items`));
      expect(items.rows).toHaveLength(1);
    }
    expect((await asUser(db, inactive, () => db.query(`select * from public.shopify_orders`))).rows).toHaveLength(0);
    await expect(asUser(db, null, () => db.query(`select * from public.shopify_orders`))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, null, () => db.query(`select * from public.shopify_order_items`))).rejects.toThrow(/permission denied/);
  });

  it("an order links to its shipment; deleting the shipment unlinks it; items go with the order", async () => {
    const courier = (await db.query<{ id: string }>(`select id from public.couriers where code = 'ekart'`)).rows[0]!.id;
    const ship = (await db.query<{ id: string }>(`insert into public.shipments (order_no, ship_to_country, courier_id, source) values ('1001', 'IN', $1, 'shopify') returning id`, [courier])).rows[0]!.id;
    await db.query(`update public.shopify_orders set shipment_id = $1 where name = '#1001'`, [ship]);
    await db.query(`delete from public.shipments where id = $1`, [ship]);
    expect((await db.query(`select shipment_id from public.shopify_orders where name = '#1001'`)).rows).toEqual([{ shipment_id: null }]);
    await expect(db.query(`insert into public.shipments (order_no, ship_to_country, courier_id, source) values ('x', 'IN', $1, 'woocommerce')`, [courier])).rejects.toThrow(/shipments_source_check/);
    await db.query(`delete from public.shopify_orders where name = '#1001'`);
    expect((await db.query(`select * from public.shopify_order_items`)).rows).toHaveLength(0);
  });

  it("box presets: Small / Medium / Large to start; admin manages, staff read", async () => {
    const names = (await asUser(db, dispatch, () => db.query<{ name: string }>(`select name from public.box_presets order by sort_order`))).rows.map((r) => r.name);
    expect(names).toEqual(["Small", "Medium", "Large"]);
    await expect(asUser(db, dispatch, () => db.query(`insert into public.box_presets (name, length_cm, width_cm, height_cm) values ('By dispatch', 10, 10, 10)`))).rejects.toThrow(/row-level security/);
    await asUser(db, admin, () => db.query(`insert into public.box_presets (name, length_cm, width_cm, height_cm) values ('Jar box', 18, 18, 22)`));
    await expect(db.query(`insert into public.box_presets (name, length_cm, width_cm, height_cm) values ('jar BOX', 1, 1, 1)`)).rejects.toThrow(/box_presets_name/);
    await expect(db.query(`insert into public.box_presets (name, length_cm, width_cm, height_cm) values ('Flat', 0, 1, 1)`)).rejects.toThrow(/length_cm/);
  });

  it("connection state and the sync log are for admins; deliveries and the quote cache for the server only", async () => {
    await db.query(`insert into public.shopify_sync_log (kind, ok, message) values ('WEBHOOK', false, 'Rejected: invalid HMAC')`);
    expect((await asUser(db, admin, () => db.query(`select * from public.shopify_sync_log`))).rows).toHaveLength(1);
    expect((await asUser(db, admin, () => db.query(`select * from public.shopify_state`))).rows).toHaveLength(1);
    expect((await asUser(db, dispatch, () => db.query(`select * from public.shopify_sync_log`))).rows).toHaveLength(0);
    expect((await asUser(db, sales, () => db.query(`select * from public.shopify_state`))).rows).toHaveLength(0);
    await expect(asUser(db, admin, () => db.query(`select * from public.shopify_webhook_deliveries`))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, admin, () => db.query(`select * from public.rate_quote_cache`))).rejects.toThrow(/permission denied/);
    await expect(db.query(`insert into public.shopify_sync_log (kind, ok) values ('OTHER', true)`)).rejects.toThrow(/kind/);
    await expect(db.query(`update public.shopify_state set initial_import_days = 15`)).rejects.toThrow(/initial_import_days/);
  });
});
