-- Hotfix for 20261201000001: a second foreign key from shipments to couriers made every
-- `courier:couriers(...)` embed ambiguous for the API (PGRST201), breaking pages that show a
-- shipment's courier. Keep the column (validated by the app) without the foreign key.
alter table public.shipments drop constraint if exists shipments_aggregator_courier_id_fkey;
