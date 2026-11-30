-- Shipway (shipping aggregator) courier, on its real adapter (src/lib/couriers/shipway).
-- Credentials come from SHIPWAY_* env variables, never from this table.
insert into public.couriers (code, name, adapter_key, is_enabled)
values ('shipway', 'Shipway', 'shipway', true)
on conflict (code) do nothing;
