-- Automatic import of shipments from courier accounts (Shipway listing, Ekart/Delhivery/Shipway
-- webhooks, report uploads, AWB lists). See src/server/imports/.

-- Where a shipment came from, and the aggregator + actual carrier it is linked to.
alter table public.shipments
  add column source text not null default 'manual'
    check (source in ('manual', 'spreadsheet', 'awb_list', 'report', 'shipway', 'delhivery', 'ekart', 'demo')),
  add column aggregator_courier_id uuid references public.couriers (id) on delete set null,
  add column aggregator_ref text,
  add column carrier_name text,
  add column order_date timestamptz,
  add column raw_import jsonb,
  add column imported_at timestamptz;
update public.shipments set source = 'demo' where is_demo;
create index shipments_awb_idx on public.shipments (upper(awb));
create index shipments_source_idx on public.shipments (source);

-- How far back the first import goes (Settings).
alter table public.app_settings
  add column import_backfill_days integer not null default 90 check (import_backfill_days between 1 and 365);

-- Import runs: how many shipments were created / updated.
alter table public.sync_runs
  add column imported integer not null default 0,
  add column updated integer not null default 0,
  add column details jsonb;
