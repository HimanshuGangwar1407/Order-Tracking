import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createTestDb, createUser } from "./harness";

let db: PGlite;
let admin: string;
let dispatch: string;
let sales: string;
let courierId: string;

async function codShipment(orderNo: string, opts: { isDemo?: boolean } = {}): Promise<string> {
  const s = await db.query<{ id: string }>(
    `insert into public.shipments (order_no, awb, ship_to_country, courier_id, payment_type, cod_amount, is_demo)
     values ($1, $1, 'IN', $2, 'COD', 750, $3) returning id`,
    [orderNo, courierId, opts.isDemo ?? false],
  );
  const id = s.rows[0]!.id;
  await db.query(`insert into public.cod_records (shipment_id, amount) values ($1, 750)`, [id]);
  return id;
}
const cod = (id: string) =>
  db.query<{ status: string; collected_at: string | null; expected: string | null }>(`select status::text, collected_at::text, expected_remittance_on::text as expected from public.cod_records where shipment_id = $1`, [id]).then((r) => r.rows[0]!);

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@example.com", "admin");
  dispatch = await createUser(db, "dispatch@example.com", "dispatch");
  sales = await createUser(db, "sales@example.com", "sales");
  courierId = (await db.query<{ id: string }>(`select id from public.couriers where code = 'ekart'`)).rows[0]!.id;
}, 60_000);

describe("COD collected on delivery", () => {
  it("marks a delivered COD shipment collected with the expected remittance date (app default 7 days)", async () => {
    const id = await codShipment("RMT-1");
    expect((await cod(id)).status).toBe("PENDING");
    await db.query(`update public.shipments set current_status = 'DELIVERED', delivered_at = '2026-11-20T10:00:00+05:30' where id = $1`, [id]);
    expect(await cod(id)).toEqual({ status: "COLLECTED", collected_at: "2026-11-20 04:30:00+00", expected: "2026-11-27" });
  });

  it("uses the courier's own cycle when set, and never downgrades a remitted record", async () => {
    await db.query(`update public.couriers set settings = settings || '{"remittance_days": 2}'::jsonb where id = $1`, [courierId]);
    const id = await codShipment("RMT-2");
    await db.query(`update public.shipments set current_status = 'DELIVERED', delivered_at = '2026-11-20T10:00:00+05:30' where id = $1`, [id]);
    expect((await cod(id)).expected).toBe("2026-11-22");
    await db.query(`update public.cod_records set status = 'REMITTED' where shipment_id = $1`, [id]);
    await db.query(`update public.shipments set current_status = 'IN_TRANSIT' where id = $1`, [id]);
    await db.query(`update public.shipments set current_status = 'DELIVERED' where id = $1`, [id]);
    expect((await cod(id)).status).toBe("REMITTED");
    await db.query(`update public.couriers set settings = settings - 'remittance_days' where id = $1`, [courierId]);
  });
});

describe("COD payer", () => {
  it("a parcel booked through an aggregator uses the aggregator's remittance cycle (it pays the COD)", async () => {
    const shipway = (await db.query<{ id: string }>(`select id from public.couriers where code = 'shipway'`)).rows[0]!.id;
    await db.query(`update public.couriers set settings = settings || '{"remittance_days": 3}'::jsonb where id = $1`, [shipway]);
    const id = await codShipment("RMT-AGG");
    await db.query(`update public.shipments set aggregator_courier_id = $2 where id = $1`, [id, shipway]);
    await db.query(`update public.shipments set current_status = 'DELIVERED', delivered_at = '2026-11-20T10:00:00+05:30' where id = $1`, [id]);
    expect((await cod(id)).expected).toBe("2026-11-23"); // Shipway's 3 days, not Ekart's / the default 7
    await db.query(`update public.couriers set settings = settings - 'remittance_days' where id = $1`, [shipway]);
  });
});

describe("remittances", () => {
  it("one row per courier + remittance id (a second upload updates it)", async () => {
    await db.query(`insert into public.remittances (courier_id, remittance_ref, net_amount) values ($1, 'CRF-1', 100)`, [courierId]);
    await expect(db.query(`insert into public.remittances (courier_id, remittance_ref, net_amount) values ($1, 'CRF-1', 100)`, [courierId])).rejects.toThrow(/duplicate key/);
    const up = await db.query<{ net_amount: string }>(
      `insert into public.remittances (courier_id, remittance_ref, net_amount) values ($1, 'CRF-1', 120)
       on conflict (courier_id, remittance_ref) do update set net_amount = excluded.net_amount returning net_amount::text`,
      [courierId],
    );
    expect(up.rows[0]!.net_amount).toBe("120.00");
    const r = (await db.query<{ id: string }>(`select id from public.remittances where remittance_ref = 'CRF-1'`)).rows[0]!.id;
    await db.query(`insert into public.remittance_items (remittance_id, awb, cod_amount) values ($1, 'A1', 100)`, [r]);
    await expect(db.query(`insert into public.remittance_items (remittance_id, awb, cod_amount) values ($1, 'A1', 100)`, [r])).rejects.toThrow(/duplicate key/);
  });

  it("admin and dispatch write remittances; sales and management only read", async () => {
    await asUser(db, dispatch, () => db.query(`insert into public.remittances (courier_id, remittance_ref) values ($1, 'BY-DISPATCH')`, [courierId]));
    await expect(asUser(db, sales, () => db.query(`insert into public.remittances (courier_id, remittance_ref) values ($1, 'BY-SALES')`, [courierId]))).rejects.toThrow(/row-level security/);
    const read = await asUser(db, sales, () => db.query(`select remittance_ref from public.remittances where remittance_ref = 'BY-DISPATCH'`));
    expect(read.rows).toHaveLength(1);
  });

  it("COD exception types exist", async () => {
    const id = await codShipment("RMT-EXC");
    await db.query(`insert into public.exceptions (shipment_id, type, title) values ($1, 'COD_NOT_REMITTED', 'x'), ($1, 'COD_MISMATCH', 'y'), ($1, 'COD_REMITTED_TWICE', 'z')`, [id]);
    const n = await db.query<{ n: number }>(`select count(*)::int as n from public.exceptions where shipment_id = $1`, [id]);
    expect(n.rows[0]!.n).toBe(3);
  });

  it("Remove demo data deletes demo remittances (and their items), never real ones", async () => {
    const demoShipment = await codShipment("RMT-DEMO", { isDemo: true });
    const demo = (await db.query<{ id: string }>(`insert into public.remittances (courier_id, remittance_ref, is_demo) values ($1, 'DEMO-R', true) returning id`, [courierId])).rows[0]!.id;
    await db.query(`insert into public.remittance_items (remittance_id, shipment_id, awb) values ($1, $2, 'RMT-DEMO')`, [demo, demoShipment]);
    await db.query(`update public.cod_records set remittance_id = $1 where shipment_id = $2`, [demo, demoShipment]);
    const res = await asUser(db, admin, () => db.query<{ r: { remittances: number } }>(`select public.remove_demo_data() as r`));
    expect(res.rows[0]!.r.remittances).toBe(1);
    const left = await db.query<{ n: number }>(`select count(*)::int as n from public.remittances where remittance_ref in ('DEMO-R', 'CRF-1')`);
    expect(left.rows[0]!.n).toBe(1); // the real one stays
  });
});
