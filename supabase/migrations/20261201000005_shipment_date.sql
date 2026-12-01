-- One "shipment date" for every period filter (dashboard, shipments list, reports, trace):
-- the order date the courier/source sends, else when the row was created in the app.
-- Imported shipments are created in bulk on the day of the import, so filtering on created_at
-- put a whole 90-day backfill on a single day.
alter table public.shipments
  add column shipment_date timestamptz generated always as (coalesce(order_date, created_at)) stored;

create index shipments_shipment_date_idx on public.shipments (shipment_date desc);

-- Dashboard / report aggregates. SECURITY INVOKER: RLS applies to the caller.
-- The period filters on the shipment date (order date, else created in the app).
create or replace function public.dashboard_kpis(from_ts timestamptz, to_ts timestamptz)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with s as (
    select * from public.shipments where shipment_date >= from_ts and shipment_date < to_ts
  )
  select jsonb_build_object(
    'total', (select count(*) from s),
    'in_transit', (select count(*) from s where current_status in ('PICKED_UP', 'IN_TRANSIT', 'AT_HUB')),
    'out_for_delivery', (select count(*) from s where current_status = 'OUT_FOR_DELIVERY'),
    'delivered', (select count(*) from s where current_status = 'DELIVERED'),
    'delayed', (select count(*) from s where is_delayed or current_status = 'DELAYED'),
    'rto', (select count(*) from s where current_status in ('RTO_INITIATED', 'RTO_DELIVERED')),
    'exceptions_open', (select count(*) from public.exceptions e join s on s.id = e.shipment_id where e.status <> 'RESOLVED'),
    'cod_pending_amount', (select coalesce(sum(c.amount), 0) from public.cod_records c join s on s.id = c.shipment_id where c.status in ('PENDING', 'COLLECTED')),
    'on_time_delivered', (select count(*) from s where current_status = 'DELIVERED' and edd is not null and delivered_at::date <= edd),
    'delivered_with_edd', (select count(*) from s where current_status = 'DELIVERED' and edd is not null)
  )
$$;

create or replace function public.shipments_per_day(from_ts timestamptz, to_ts timestamptz, tz text default 'Asia/Kolkata')
returns table (day date, total bigint, delivered bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select (s.shipment_date at time zone tz)::date, count(*), count(*) filter (where s.current_status = 'DELIVERED')
  from public.shipments s
  where s.shipment_date >= from_ts and s.shipment_date < to_ts
  group by 1
  order by 1
$$;

-- Per courier (and optionally per state): volume, delivered, on-time, RTO, NDR, transit days.
create or replace function public.courier_performance(from_ts timestamptz, to_ts timestamptz, by_state boolean default false)
returns table (
  courier_id uuid, courier_name text, state text, total bigint, delivered bigint, on_time bigint,
  delivered_with_edd bigint, rto bigint, ndr bigint, delayed bigint, avg_transit_days numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id, c.name,
    case when by_state then coalesce(s.ship_to_state, '—') end,
    count(*),
    count(*) filter (where s.current_status = 'DELIVERED'),
    count(*) filter (where s.current_status = 'DELIVERED' and s.edd is not null and s.delivered_at::date <= s.edd),
    count(*) filter (where s.current_status = 'DELIVERED' and s.edd is not null),
    count(*) filter (where s.current_status in ('RTO_INITIATED', 'RTO_DELIVERED')),
    count(*) filter (where s.attempt_count > 0 or s.current_status = 'DELIVERY_FAILED'),
    count(*) filter (where s.is_delayed),
    round(avg(extract(epoch from (s.delivered_at - s.dispatched_at)) / 86400)
      filter (where s.delivered_at is not null and s.dispatched_at is not null)::numeric, 1)
  from public.shipments s
  join public.couriers c on c.id = s.courier_id
  where s.shipment_date >= from_ts and s.shipment_date < to_ts
  group by c.id, c.name, 3
  order by c.name, 3
$$;

create or replace function public.region_breakdown(from_ts timestamptz, to_ts timestamptz)
returns table (country text, state text, total bigint, delivered bigint, rto bigint, delayed bigint, cod_amount numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  select s.ship_to_country::text, coalesce(s.ship_to_state, '—'), count(*),
    count(*) filter (where s.current_status = 'DELIVERED'),
    count(*) filter (where s.current_status in ('RTO_INITIATED', 'RTO_DELIVERED')),
    count(*) filter (where s.is_delayed),
    coalesce(sum(s.cod_amount) filter (where s.payment_type = 'COD'), 0)
  from public.shipments s
  where s.shipment_date >= from_ts and s.shipment_date < to_ts
  group by 1, 2
  order by 3 desc
$$;

revoke all on function public.dashboard_kpis(timestamptz, timestamptz) from public, anon;
revoke all on function public.shipments_per_day(timestamptz, timestamptz, text) from public, anon;
revoke all on function public.courier_performance(timestamptz, timestamptz, boolean) from public, anon;
revoke all on function public.region_breakdown(timestamptz, timestamptz) from public, anon;
grant execute on function public.dashboard_kpis(timestamptz, timestamptz) to authenticated, service_role;
