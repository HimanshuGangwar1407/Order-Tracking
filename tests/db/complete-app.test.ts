import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createTestDb, createUser } from "./harness";

let db: PGlite;
let admin: string;
let dispatch: string;
let sales: string;
let management: string;
let courierId: string;

async function shipment(orderNo: string, isDemo: boolean, extra = ""): Promise<string> {
  const res = await db.query<{ id: string }>(
    `insert into public.shipments (order_no, awb, ship_to_country, courier_id, is_demo${extra ? ", " + extra.split("=")[0] : ""})
     values ($1, $1, 'IN', $2, $3${extra ? ", " + extra.split("=")[1] : ""}) returning id`,
    [orderNo, courierId, isDemo],
  );
  return res.rows[0]!.id;
}

beforeAll(async () => {
  db = await createTestDb();
  admin = await createUser(db, "admin@example.com", "admin");
  dispatch = await createUser(db, "dispatch@example.com", "dispatch");
  sales = await createUser(db, "sales@example.com", "sales");
  management = await createUser(db, "mgmt@example.com", "management");
  courierId = (await db.query<{ id: string }>(`select id from public.couriers where code = 'ekart'`)).rows[0]!.id;
}, 60_000);

describe("demo data", () => {
  it("only admins can remove it, and only demo rows go", async () => {
    const real = await shipment("REAL-1", false);
    const demo = await shipment("DEMO-1", true);
    await db.query(`insert into public.cod_records (shipment_id, amount) values ($1, 100), ($2, 200)`, [real, demo]);
    await db.query(`insert into public.products (sku, name, is_demo) values ('DEMO-SKU', 'Demo', true), ('REAL-SKU', 'Real', false)`);

    await expect(asUser(db, dispatch, () => db.query(`select public.remove_demo_data()`))).rejects.toThrow(/only admins/);
    const res = await asUser(db, admin, () => db.query<{ r: { shipments: number; products: number } }>(`select public.remove_demo_data() as r`));
    expect(res.rows[0]!.r).toMatchObject({ shipments: 1, products: 1 });

    const left = await db.query<{ order_no: string }>(`select order_no from public.shipments where order_no in ('REAL-1', 'DEMO-1')`);
    expect(left.rows.map((r) => r.order_no)).toEqual(["REAL-1"]);
    expect((await db.query(`select 1 from public.cod_records`)).rows).toHaveLength(1);
    expect((await db.query(`select sku from public.products where sku in ('DEMO-SKU', 'REAL-SKU')`)).rows).toEqual([{ sku: "REAL-SKU" }]);
    // One audit entry for the whole removal, not one per row.
    const audit = await db.query<{ action: string }>(`select action from public.audit_log where actor_id = $1`, [admin]);
    expect(audit.rows.map((r) => r.action)).toEqual(["demo.remove"]);
  });
});

describe("exceptions", () => {
  it("allows one unresolved exception per shipment and type", async () => {
    const id = await shipment("EXC-1", false);
    await db.query(`insert into public.exceptions (shipment_id, type, title) values ($1, 'NO_SCAN', 'No scan')`, [id]);
    await expect(db.query(`insert into public.exceptions (shipment_id, type, title) values ($1, 'NO_SCAN', 'again')`, [id])).rejects.toThrow(/duplicate/);
    await db.query(`update public.exceptions set status = 'RESOLVED' where shipment_id = $1`, [id]);
    await db.query(`insert into public.exceptions (shipment_id, type, title) values ($1, 'NO_SCAN', 'new one')`, [id]);
  });

  it("is worked by admin/dispatch/sales; management can only read", async () => {
    const id = await shipment("EXC-2", false);
    const exc = (await db.query<{ id: string }>(`insert into public.exceptions (shipment_id, type, title) values ($1, 'RTO', 'RTO') returning id`, [id])).rows[0]!.id;
    await asUser(db, sales, () => db.query(`insert into public.exception_notes (exception_id, author_id, body) values ($1, $2, 'called customer')`, [exc, sales]));
    await asUser(db, sales, () => db.query(`update public.exceptions set status = 'IN_PROGRESS' where id = $1`, [exc]));
    await expect(
      asUser(db, management, () => db.query(`insert into public.exception_notes (exception_id, author_id, body) values ($1, $2, 'x')`, [exc, management])),
    ).rejects.toThrow(/row-level security/);
    const upd = await asUser(db, management, () => db.query(`update public.exceptions set status = 'RESOLVED' where id = $1 returning id`, [exc]));
    expect(upd.rows).toHaveLength(0);
    const read = await asUser(db, management, () => db.query(`select id from public.exceptions where id = $1`, [exc]));
    expect(read.rows).toHaveLength(1);
    // Notes can't be written in someone else's name.
    await expect(
      asUser(db, dispatch, () => db.query(`insert into public.exception_notes (exception_id, author_id, body) values ($1, $2, 'x')`, [exc, sales])),
    ).rejects.toThrow(/row-level security/);
  });
});

describe("COD, settings, notifications", () => {
  it("COD is updated by admin/dispatch only", async () => {
    const id = await shipment("COD-1", false);
    await db.query(`insert into public.cod_records (shipment_id, amount) values ($1, 499)`, [id]);
    const bySales = await asUser(db, sales, () => db.query(`update public.cod_records set status = 'REMITTED' where shipment_id = $1 returning id`, [id]));
    expect(bySales.rows).toHaveLength(0);
    const byDispatch = await asUser(db, dispatch, () => db.query(`update public.cod_records set status = 'COLLECTED' where shipment_id = $1 returning id`, [id]));
    expect(byDispatch.rows).toHaveLength(1);
  });

  it("ships default templates for every event and channel, with all rules switched off", async () => {
    expect((await db.query(`select 1 from public.notification_templates`)).rows).toHaveLength(18);
    const rules = await db.query<{ n: number; enabled: number }>(`select count(*)::int n, count(*) filter (where is_enabled)::int enabled from public.notification_rules`);
    expect(rules.rows[0]).toEqual({ n: 36, enabled: 0 });
  });

  it("only admins edit SLA rules and templates", async () => {
    await expect(asUser(db, dispatch, () => db.query(`insert into public.sla_rules (max_transit_days) values (3)`))).rejects.toThrow(/row-level security/);
    await asUser(db, admin, () => db.query(`insert into public.sla_rules (max_transit_days, state) values (3, 'Delhi')`));
    const upd = await asUser(db, dispatch, () => db.query(`update public.notification_templates set body = 'x' returning id`));
    expect(upd.rows).toHaveLength(0);
  });

  it("has settings defaults (no 'Your Company')", async () => {
    await db.query(`insert into public.app_settings (id) values (true) on conflict do nothing`);
    const s = await db.query(`select company_name, no_scan_hours, polling_interval_minutes, default_sla_days from public.app_settings`);
    expect(s.rows[0]).toEqual({ company_name: "Order Tracking", no_scan_hours: 48, polling_interval_minutes: 60, default_sla_days: 5 });
  });

  it("outbox and sync runs are read-only for app users", async () => {
    await expect(
      asUser(db, admin, () => db.query(`insert into public.notification_outbox (event, channel, audience, recipient, body, dedupe_key) values ('DELIVERED','EMAIL','CUSTOMER','a@b.c','x','k')`)),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("reporting functions", () => {
  it("compute KPIs, per-day counts, courier performance and regions", async () => {
    const from = "2000-01-01";
    const to = "2100-01-01";
    const delivered = await shipment("KPI-1", false, "current_status='DELIVERED'");
    await db.query(`update public.shipments set edd = current_date, delivered_at = now(), dispatched_at = now() - interval '2 days', ship_to_state = 'Delhi' where id = $1`, [delivered]);
    const kpi = await asUser(db, management, () => db.query<{ k: Record<string, number> }>(`select public.dashboard_kpis($1, $2) k`, [from, to]));
    expect(kpi.rows[0]!.k.delivered).toBeGreaterThanOrEqual(1);
    expect(kpi.rows[0]!.k.on_time_delivered).toBeGreaterThanOrEqual(1);
    const perDay = await asUser(db, management, () => db.query(`select * from public.shipments_per_day($1, $2)`, [from, to]));
    expect(perDay.rows.length).toBeGreaterThan(0);
    const perf = await asUser(db, management, () => db.query<{ avg_transit_days: string }>(`select * from public.courier_performance($1, $2, true)`, [from, to]));
    expect(perf.rows.some((r) => Number(r.avg_transit_days) === 2)).toBe(true);
    const regions = await asUser(db, management, () => db.query<{ state: string }>(`select * from public.region_breakdown($1, $2)`, [from, to]));
    expect(regions.rows.map((r) => r.state)).toContain("Delhi");
  });
});

describe("period filters use the shipment date (order date, else created)", () => {
  it("an imported shipment counts on its order date, not on the import day", async () => {
    const imported = await shipment("DATE-IMPORTED", false, "order_date='2026-10-20T10:00:00+05:30'");
    const manual = await shipment("DATE-MANUAL", false);
    const row = await db.query<{ id: string; shipment_date: string }>(`select id, shipment_date::text from public.shipments where id in ($1, $2)`, [imported, manual]);
    const byId = new Map(row.rows.map((r) => [r.id, r.shipment_date]));
    expect(byId.get(imported)).toMatch(/^2026-10-20 04:30:00/); // stored UTC
    expect(byId.get(manual)).toBeTruthy(); // falls back to created_at

    const kpis = (from: string, to: string) =>
      asUser(db, management, () => db.query<{ k: { total: number } }>(`select public.dashboard_kpis($1, $2) as k`, [from, to])).then((r) => Number(r.rows[0]!.k.total));
    const october = await kpis("2026-10-20T00:00:00+05:30", "2026-10-21T00:00:00+05:30");
    expect(october).toBe(1);
    const perDay = await asUser(db, management, () =>
      db.query<{ day: string; total: number }>(`select day::text, total from public.shipments_per_day($1, $2, 'Asia/Kolkata')`, ["2026-10-01T00:00:00+05:30", "2026-11-01T00:00:00+05:30"]),
    );
    expect(perDay.rows).toEqual([{ day: "2026-10-20", total: 1 }]);
    // Generated: can't be written directly.
    await expect(db.query(`update public.shipments set shipment_date = now() where id = $1`, [imported])).rejects.toThrow(/generated|can only be updated/i);
  });
});
