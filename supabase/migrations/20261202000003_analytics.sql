-- Analytics: sales, shipping spend, returns, profit / ROI and cash flow.
--
-- Cost data per shipment comes from (best first): ACTUAL (courier charges report, remittance
-- deductions per AWB), QUOTED (the booking quote from Send a Parcel), ESTIMATED (the courier's rate
-- API or our rate card, for shipments with nothing better). None of Shipway, Delhivery or Ekart
-- documents an API for actual charges, invoices or weight-discrepancy charges (checked 2026-12-02).

-- ---------------------------------------------------------------- products: cost and price
alter table public.products
  add column cost_price    numeric(12,2) check (cost_price is null or cost_price >= 0),
  add column selling_price numeric(12,2) check (selling_price is null or selling_price >= 0),
  add column category      text check (category is null or length(category) <= 80),
  add column gst_percent   numeric(5,2) check (gst_percent is null or gst_percent between 0 and 100);

-- ---------------------------------------------------------------- shipments: value basis
alter table public.shipments
  -- Whether declared_value (the order / invoice value) includes GST, and at what rate.
  add column values_include_gst      boolean not null default true,
  add column gst_percent             numeric(5,2) check (gst_percent is null or gst_percent between 0 and 100),
  -- Send a Parcel: the cheapest quote available when this one was booked (savings view).
  add column booking_cheapest_price  numeric(12,2),
  -- Shipping fee the customer paid (part of the order value), e.g. Shipway getorders shipping_cost.
  add column customer_shipping_fee   numeric(12,2);

alter table public.app_settings
  add column default_gst_percent  numeric(5,2) not null default 18 check (default_gst_percent between 0 and 100),
  -- Sales users see sales analytics only, unless an admin allows costs / profit too.
  add column sales_can_see_costs  boolean not null default false;

-- Shipway's order listing carries the customer's shipping fee: backfill it for imported orders.
update public.shipments
   set customer_shipping_fee = nullif(raw_import ->> 'shipping_cost', '')::numeric
 where source = 'shipway' and raw_import ? 'shipping_cost' and (raw_import ->> 'shipping_cost') ~ '^[0-9.]+$';

-- ---------------------------------------------------------------- shipping charges per shipment
create type public.charge_kind as enum ('FREIGHT', 'COD', 'FUEL', 'GST', 'WEIGHT_DISCREPANCY', 'RTO', 'REVERSE', 'OTHER');
create type public.charge_basis as enum ('ACTUAL', 'QUOTED', 'ESTIMATED');

create table public.shipment_charges (
  id           uuid primary key default gen_random_uuid(),
  shipment_id  uuid not null references public.shipments (id) on delete cascade,
  kind         public.charge_kind not null,
  basis        public.charge_basis not null,
  amount       numeric(12,2) not null,
  source       text not null check (source in ('booking', 'remittance', 'charges_report', 'rate_api', 'rate_card', 'manual')),
  reference    text,
  raw          jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- One line per shipment, kind, basis and source: re-imports update it.
  unique (shipment_id, kind, basis, source)
);
create index shipment_charges_shipment_idx on public.shipment_charges (shipment_id);
create trigger shipment_charges_updated_at before update on public.shipment_charges for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- other monthly costs
create table public.other_costs (
  id          uuid primary key default gen_random_uuid(),
  month       date not null check (extract(day from month) = 1),
  category    text not null check (length(category) between 1 and 60),
  amount      numeric(12,2) not null check (amount >= 0),
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (month, category)
);
create trigger other_costs_updated_at before update on public.other_costs for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- sales not shipped through the couriers
create table public.external_sales (
  id                  uuid primary key default gen_random_uuid(),
  order_no            text not null,
  sale_date           date not null,
  customer            text,
  state               text,
  city                text,
  postal_code         text,
  payment_type        text check (payment_type is null or payment_type in ('PREPAID', 'COD')),
  sku                 text not null default '',
  product             text,
  category            text,
  qty                 int not null default 1 check (qty > 0),
  value               numeric(12,2) not null check (value >= 0),
  values_include_gst  boolean not null default true,
  gst_percent         numeric(5,2),
  cost                numeric(12,2) check (cost is null or cost >= 0),
  source_file         text,
  created_at          timestamptz not null default now(),
  unique (order_no, sku)
);
create index external_sales_date_idx on public.external_sales (sale_date);

-- ---------------------------------------------------------------- privileges + RLS
grant select, insert, update, delete on public.shipment_charges, public.other_costs, public.external_sales to authenticated;
grant all on public.shipment_charges, public.other_costs, public.external_sales to service_role;
alter table public.shipment_charges enable row level security;
alter table public.other_costs      enable row level security;
alter table public.external_sales   enable row level security;
-- Costs are admin / management data (Sales sees them only through the app when allowed).
create policy shipment_charges_select on public.shipment_charges for select to authenticated using ((select public.has_role('admin', 'management', 'dispatch')));
create policy other_costs_select on public.other_costs for select to authenticated using ((select public.has_role('admin', 'management')));
create policy external_sales_select on public.external_sales for select to authenticated using ((select public.is_staff()));
create policy shipment_charges_write on public.shipment_charges for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create policy other_costs_write on public.other_costs for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create policy external_sales_write on public.external_sales for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create trigger other_costs_audit after insert or update or delete on public.other_costs for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------- fact tables (materialised views)
-- One row per shipment with everything analytics needs. Per charge kind the best basis wins:
-- ACTUAL > QUOTED > ESTIMATED (summed over sources of that basis). Read by the server only
-- (service role): materialised views have no RLS, and Sales may not see the cost columns.
create materialized view public.analytics_shipment_facts as
with charges as (
  select shipment_id, kind, basis, sum(amount) as amount,
         row_number() over (partition by shipment_id, kind order by case basis when 'ACTUAL' then 1 when 'QUOTED' then 2 else 3 end) as pick
    from public.shipment_charges
   group by shipment_id, kind, basis
), best as (
  select shipment_id,
         coalesce(sum(amount) filter (where kind = 'FREIGHT'), 0)            as freight,
         coalesce(sum(amount) filter (where kind = 'COD'), 0)                as cod_charge,
         coalesce(sum(amount) filter (where kind = 'FUEL'), 0)               as fuel,
         coalesce(sum(amount) filter (where kind = 'GST'), 0)                as gst_on_charges,
         coalesce(sum(amount) filter (where kind = 'WEIGHT_DISCREPANCY'), 0) as weight_discrepancy,
         coalesce(sum(amount) filter (where kind = 'RTO'), 0)                as rto_charge,
         coalesce(sum(amount) filter (where kind = 'REVERSE'), 0)            as reverse_charge,
         coalesce(sum(amount) filter (where kind = 'OTHER'), 0)              as other_charge,
         bool_or(kind in ('FREIGHT')) as has_freight,
         -- The weakest basis used for this shipment's cost (ACTUAL only if every used kind is actual).
         max(case basis when 'ACTUAL' then 1 when 'QUOTED' then 2 else 3 end) as basis_rank
    from charges where pick = 1
   group by shipment_id
), items as (
  select i.shipment_id,
         sum(i.qty) as units,
         sum(i.qty * p.cost_price) as product_cost,
         bool_and(p.cost_price is not null) as cost_known
    from public.shipment_items i
    left join public.products p on p.id = i.product_id or (i.product_id is null and p.sku = i.sku)
   group by i.shipment_id
)
select s.id                                                    as shipment_id,
       s.is_demo,
       (s.shipment_date at time zone 'Asia/Kolkata')::date     as day,
       date_trunc('month', s.shipment_date at time zone 'Asia/Kolkata')::date as month,
       s.courier_id,
       coalesce(s.aggregator_courier_id, s.courier_id)         as payer_id,
       s.carrier_name,
       s.ship_to_state                                         as state,
       s.ship_to_city                                          as city,
       s.ship_to_postal_code                                   as postal_code,
       coalesce(cu.name, s.ship_to_name)                       as customer,
       s.payment_type::text                                    as payment_type,
       s.current_status::text                                  as status,
       coalesce(s.declared_value, 0)                           as order_value,
       s.values_include_gst,
       coalesce(s.gst_percent, (select a.default_gst_percent from public.app_settings a limit 1), 18) as gst_percent,
       coalesce(s.customer_shipping_fee, 0)                    as customer_shipping_fee,
       coalesce(s.weight_kg, 0)                                as weight_kg,
       coalesce(it.units, 0)                                   as units,
       coalesce(it.product_cost, 0)                            as product_cost,
       coalesce(it.cost_known, false)                          as product_cost_known,
       coalesce(b.freight, 0) as freight, coalesce(b.cod_charge, 0) as cod_charge, coalesce(b.fuel, 0) as fuel,
       coalesce(b.gst_on_charges, 0) as gst_on_charges, coalesce(b.weight_discrepancy, 0) as weight_discrepancy,
       coalesce(b.rto_charge, 0) as rto_charge, coalesce(b.reverse_charge, 0) as reverse_charge, coalesce(b.other_charge, 0) as other_charge,
       case b.basis_rank when 1 then 'ACTUAL' when 2 then 'QUOTED' when 3 then 'ESTIMATED' else 'NONE' end as cost_basis,
       s.booking_price,
       s.booking_cheapest_price,
       r.reason_code                                           as rto_reason,
       cod.status::text                                        as cod_status,
       cod.amount                                              as cod_amount,
       cod.collected_at,
       cod.remitted_at,
       cod.remitted_amount
  from public.shipments s
  left join public.customers cu on cu.id = s.customer_id
  left join best b on b.shipment_id = s.id
  left join items it on it.shipment_id = s.id
  left join public.rto_records r on r.shipment_id = s.id
  left join public.cod_records cod on cod.shipment_id = s.id;
create unique index analytics_shipment_facts_pk on public.analytics_shipment_facts (shipment_id);
create index analytics_shipment_facts_day on public.analytics_shipment_facts (day);

-- One row per product line: sales, units and cost by product / category. A line's value is its
-- share of the order value (by qty × unit value where known, else by quantity).
create materialized view public.analytics_item_facts as
with lines as (
  select i.id as item_id, i.shipment_id, i.sku, coalesce(p.name, i.name) as name, coalesce(p.category, 'Uncategorised') as category,
         i.qty, p.cost_price, coalesce(p.unit_value, p.selling_price) as unit_value
    from public.shipment_items i
    left join public.products p on p.id = i.product_id or (i.product_id is null and p.sku = i.sku)
), known as (
  select shipment_id, bool_and(unit_value is not null) as all_known from lines group by shipment_id
), weighted as (
  select l.*, case when k.all_known then l.qty * l.unit_value else l.qty end as w
    from lines l join known k on k.shipment_id = l.shipment_id
), weights as (
  select x.*, sum(x.w) over (partition by x.shipment_id) as w_total from weighted x
)
select w.item_id, w.shipment_id, w.sku, w.name, w.category, w.qty,
       case when w.w_total > 0 then round(coalesce(s.declared_value, 0) * w.w / w.w_total, 2) else 0 end as line_value,
       w.qty * w.cost_price as line_cost,
       w.cost_price is not null as cost_known
  from weights w
  join public.shipments s on s.id = w.shipment_id;
create unique index analytics_item_facts_pk on public.analytics_item_facts (item_id);
create index analytics_item_facts_shipment on public.analytics_item_facts (shipment_id);

revoke all on public.analytics_shipment_facts, public.analytics_item_facts from public, anon, authenticated;
grant select on public.analytics_shipment_facts, public.analytics_item_facts to service_role;

create or replace function public.refresh_analytics()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  refresh materialized view concurrently public.analytics_shipment_facts;
  refresh materialized view concurrently public.analytics_item_facts;
end;
$$;
revoke all on function public.refresh_analytics() from public, anon, authenticated;
grant execute on function public.refresh_analytics() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Every 30 minutes, inside the database (no HTTP round trip needed).
    perform cron.schedule('refresh-analytics', '*/30 * * * *', $cmd$select public.refresh_analytics()$cmd$);
  end if;
end;
$$;
