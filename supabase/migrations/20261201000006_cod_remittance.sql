-- COD remittance: what each courier (or aggregator) paid us, in which payout, for which shipments.
--
-- None of Shipway, Delhivery or Ekart documents a remittance / payout API (checked 2026-12-01), so
-- remittances come from the courier's remittance report (CSV/Excel upload, mapping saved per
-- courier). COD "collected" is derived from delivery: a delivered COD shipment is cash the courier
-- holds until it is remitted.

-- ---------------------------------------------------------------- remittances
create type public.remittance_status as enum ('PENDING', 'PROCESSING', 'REMITTED');

create table public.remittances (
  id                 uuid primary key default gen_random_uuid(),
  courier_id         uuid not null references public.couriers (id) on delete restrict,
  -- The courier's remittance / batch / CRF id; when the report has none, the UTR stands in.
  remittance_ref     text not null check (length(remittance_ref) between 1 and 120),
  utr                text check (utr is null or length(utr) <= 120),
  remitted_on        date,
  currency           char(3) not null default 'INR',
  gross_amount       numeric(12,2) not null default 0,
  freight_deduction  numeric(12,2) not null default 0,
  cod_charges        numeric(12,2) not null default 0,
  rto_charges        numeric(12,2) not null default 0,
  other_deductions   numeric(12,2) not null default 0,
  net_amount         numeric(12,2) not null default 0,
  status             public.remittance_status not null default 'REMITTED',
  source             text not null default 'report' check (source in ('api', 'report', 'manual', 'demo')),
  -- Bank statement match (optional upload): when and how much actually arrived for this UTR.
  bank_received_on   date,
  bank_amount        numeric(12,2),
  bank_reference     text,
  raw                jsonb,
  is_demo            boolean not null default false,
  imported_at        timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  -- Deduplication: one row per courier + remittance id (the same report uploaded twice updates it).
  unique (courier_id, remittance_ref)
);
create index remittances_date_idx on public.remittances (remitted_on desc);
create index remittances_utr_idx on public.remittances (upper(utr)) where utr is not null;
create trigger remittances_updated_at before update on public.remittances for each row execute function public.set_updated_at();

-- The shipments in each remittance. shipment_id is null when the AWB isn't in the app (kept so the
-- totals still match the courier's report; shown as "not in the app").
create table public.remittance_items (
  id             uuid primary key default gen_random_uuid(),
  remittance_id  uuid not null references public.remittances (id) on delete cascade,
  shipment_id    uuid references public.shipments (id) on delete set null,
  awb            text not null check (length(awb) between 1 and 80),
  order_no       text,
  cod_amount     numeric(12,2),
  delivered_on   date,
  raw            jsonb,
  created_at     timestamptz not null default now(),
  unique (remittance_id, awb)
);
create index remittance_items_shipment_idx on public.remittance_items (shipment_id);
create index remittance_items_awb_idx on public.remittance_items (upper(awb));

-- ---------------------------------------------------------------- per shipment
-- cod_records is the shipment's COD state (1:1): amount, collected (status + collected_at), remitted
-- (status + remitted_at + remittance_ref + remitted_amount). Added: which remittance paid it, its
-- UTR, and when the money is expected.
alter table public.cod_records
  add column remittance_id uuid references public.remittances (id) on delete set null,
  add column utr text,
  add column expected_remittance_on date;
create index cod_records_remittance_idx on public.cod_records (remittance_id);

-- Days from delivery to expected remittance (courier cycle). Per courier override in
-- couriers.settings.remittance_days.
alter table public.app_settings
  add column cod_remittance_days int not null default 7 check (cod_remittance_days between 0 and 90);

-- ---------------------------------------------------------------- collected on delivery
-- A delivered COD shipment means the courier collected the cash: mark it COLLECTED with the
-- delivery date and the expected remittance date. Works for every source (poll, webhook, import).
create or replace function public.cod_expected_on(p_courier uuid, p_collected timestamptz)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select ((p_collected at time zone 'Asia/Kolkata')::date
          + coalesce((select nullif(c.settings ->> 'remittance_days', '')::int from public.couriers c where c.id = p_courier),
                     (select s.cod_remittance_days from public.app_settings s limit 1),
                     7))
$$;

create or replace function public.cod_mark_collected()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  at timestamptz;
begin
  if new.payment_type = 'COD' and new.current_status = 'DELIVERED'
     and (tg_op = 'INSERT' or old.current_status is distinct from 'DELIVERED') then
    at := coalesce(new.delivered_at, new.current_status_at, now());
    update public.cod_records r
       set status = 'COLLECTED',
           collected_at = coalesce(r.collected_at, at),
           expected_remittance_on = coalesce(r.expected_remittance_on, public.cod_expected_on(new.courier_id, coalesce(r.collected_at, at)))
     where r.shipment_id = new.id and r.status = 'PENDING';
  end if;
  return new;
end;
$$;

create trigger shipments_cod_collected
  after insert or update of current_status on public.shipments
  for each row execute function public.cod_mark_collected();

-- Existing delivered COD shipments (delivered before this migration).
update public.cod_records r
   set status = 'COLLECTED',
       collected_at = coalesce(r.collected_at, s.delivered_at, s.current_status_at),
       expected_remittance_on = coalesce(r.expected_remittance_on, public.cod_expected_on(s.courier_id, coalesce(r.collected_at, s.delivered_at, s.current_status_at)))
  from public.shipments s
 where s.id = r.shipment_id and s.payment_type = 'COD' and s.current_status = 'DELIVERED' and r.status = 'PENDING';
update public.cod_records r
   set expected_remittance_on = public.cod_expected_on(s.courier_id, r.collected_at)
  from public.shipments s
 where s.id = r.shipment_id and r.collected_at is not null and r.expected_remittance_on is null;

-- ---------------------------------------------------------------- reconciliation exceptions
alter type public.exception_type add value if not exists 'COD_MISMATCH';
alter type public.exception_type add value if not exists 'COD_NOT_REMITTED';
alter type public.exception_type add value if not exists 'COD_REMITTED_TWICE';

-- ---------------------------------------------------------------- privileges + RLS
grant select, insert, update, delete on public.remittances, public.remittance_items to authenticated;
grant all on public.remittances, public.remittance_items to service_role;
alter table public.remittances      enable row level security;
alter table public.remittance_items enable row level security;

-- Everyone on staff reads; COD reconcilers (admin, dispatch: src/lib/permissions.ts) write.
create policy remittances_select on public.remittances for select to authenticated using ((select public.is_staff()));
create policy remittance_items_select on public.remittance_items for select to authenticated using ((select public.is_staff()));
create policy remittances_write on public.remittances for all to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));
create policy remittance_items_write on public.remittance_items for all to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));

create trigger remittances_audit after insert or update or delete on public.remittances
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------- demo removal covers remittances
create or replace function public.remove_demo_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n_shipments int;
  n_customers int;
  n_products int;
  n_remittances int;
begin
  if not public.has_role('admin') then
    raise exception 'only admins can remove demo data' using errcode = '42501';
  end if;
  perform set_config('app.skip_audit', 'on', true);
  delete from public.remittances where is_demo;
  get diagnostics n_remittances = row_count;
  delete from public.shipments where is_demo;
  get diagnostics n_shipments = row_count;
  delete from public.customers c where c.is_demo
    and not exists (select 1 from public.shipments s where s.customer_id = c.id);
  get diagnostics n_customers = row_count;
  delete from public.products p where p.is_demo
    and not exists (select 1 from public.shipment_items i where i.product_id = p.id);
  get diagnostics n_products = row_count;
  perform set_config('app.skip_audit', 'off', true);
  insert into public.audit_log (actor_id, actor_type, action, entity, meta)
  values (auth.uid(), 'user', 'demo.remove', 'shipments',
          jsonb_build_object('shipments', n_shipments, 'customers', n_customers, 'products', n_products, 'remittances', n_remittances));
  return jsonb_build_object('shipments', n_shipments, 'customers', n_customers, 'products', n_products, 'remittances', n_remittances);
end;
$$;
