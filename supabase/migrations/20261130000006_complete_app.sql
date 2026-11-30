-- Complete app: demo flags, exceptions, COD, returns, POD, SLA rules, notes, notifications,
-- report schedules, sync runs, settings, Storage buckets, Realtime and reporting functions.

-- ================================================================ demo flags
alter table public.shipments add column is_demo boolean not null default false;
alter table public.customers add column is_demo boolean not null default false;
alter table public.products  add column is_demo boolean not null default false;
create index shipments_is_demo_idx on public.shipments (is_demo) where is_demo;

-- ================================================================ shipments: extra columns
alter table public.shipments
  add column label_path          text,
  add column cancelled_at        timestamptz,
  add column booked_via_api      boolean not null default false,
  add column origin_city         text,
  add column origin_postal_code  text;
create index shipments_created_idx on public.shipments (created_at desc);
create index shipments_state_idx on public.shipments (ship_to_state);
create index shipments_country_idx on public.shipments (ship_to_country);
create index shipment_items_sku_trgm on public.shipment_items using gin (sku extensions.gin_trgm_ops);
create index shipment_items_batch_trgm on public.shipment_items using gin (batch_no extensions.gin_trgm_ops);
create index shipment_items_name_trgm on public.shipment_items using gin (name extensions.gin_trgm_ops);

-- ================================================================ settings
alter table public.app_settings
  add column company_address   text,
  add column company_phone     text,
  add column company_email     text,
  add column company_website   text,
  add column gstin             text,
  add column support_email     text,
  add column no_scan_hours     integer not null default 48 check (no_scan_hours between 1 and 720),
  add column polling_interval_minutes integer not null default 60 check (polling_interval_minutes between 15 and 1440),
  add column default_sla_days  integer not null default 5 check (default_sla_days between 1 and 90);
alter table public.app_settings alter column company_name set default 'Order Tracking';
update public.app_settings set company_name = 'Order Tracking' where company_name = 'Your Company';
alter table public.app_settings alter column timezone set default 'Asia/Kolkata';

-- SLA rules: most specific match wins (courier + state > courier > state/country > default).
create table public.sla_rules (
  id                uuid primary key default gen_random_uuid(),
  courier_id        uuid references public.couriers (id) on delete cascade,
  country           char(2) check (country is null or country ~ '^[A-Z]{2}$'),
  state             text,
  max_transit_days  integer not null check (max_transit_days between 1 and 90),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create trigger sla_rules_updated_at before update on public.sla_rules for each row execute function public.set_updated_at();

-- ================================================================ exceptions
create type public.exception_type as enum
  ('SLA_BREACH', 'NO_SCAN', 'FAILED_DELIVERY', 'ADDRESS_ISSUE', 'RTO', 'LOST', 'DAMAGED', 'UNKNOWN_STATUS');
create type public.exception_status as enum ('OPEN', 'IN_PROGRESS', 'RESOLVED');
create type public.exception_priority as enum ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

create table public.exceptions (
  id                 uuid primary key default gen_random_uuid(),
  shipment_id        uuid not null references public.shipments (id) on delete cascade,
  type               public.exception_type not null,
  priority           public.exception_priority not null default 'MEDIUM',
  status             public.exception_status not null default 'OPEN',
  title              text not null,
  details            text,
  assignee_id        uuid references public.profiles (id) on delete set null,
  follow_up_at       timestamptz,
  resolution_reason  text,
  resolution_note    text,
  is_auto            boolean not null default true,
  opened_at          timestamptz not null default now(),
  last_detected_at   timestamptz not null default now(),
  resolved_at        timestamptz,
  resolved_by        uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
-- One unresolved exception per shipment and type.
create unique index exceptions_one_open on public.exceptions (shipment_id, type) where status <> 'RESOLVED';
create index exceptions_status_idx on public.exceptions (status, priority);
create index exceptions_assignee_idx on public.exceptions (assignee_id) where status <> 'RESOLVED';
create trigger exceptions_updated_at before update on public.exceptions for each row execute function public.set_updated_at();

create table public.exception_notes (
  id            uuid primary key default gen_random_uuid(),
  exception_id  uuid not null references public.exceptions (id) on delete cascade,
  author_id     uuid references public.profiles (id) on delete set null,
  body          text not null check (length(body) between 1 and 5000),
  created_at    timestamptz not null default now()
);
create index exception_notes_exception_idx on public.exception_notes (exception_id, created_at);

-- ================================================================ COD, returns, POD, notes
create type public.cod_status as enum ('PENDING', 'COLLECTED', 'REMITTED', 'DISPUTED');
create table public.cod_records (
  id               uuid primary key default gen_random_uuid(),
  shipment_id      uuid not null unique references public.shipments (id) on delete cascade,
  amount           numeric(12,2) not null check (amount >= 0),
  currency         char(3) not null default 'INR',
  status           public.cod_status not null default 'PENDING',
  collected_at     timestamptz,
  remitted_at      timestamptz,
  remittance_ref   text,
  remitted_amount  numeric(12,2) check (remitted_amount is null or remitted_amount >= 0),
  notes            text,
  updated_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index cod_records_status_idx on public.cod_records (status);
create trigger cod_records_updated_at before update on public.cod_records for each row execute function public.set_updated_at();

create type public.rto_status as enum ('INITIATED', 'IN_TRANSIT', 'RECEIVED', 'CLOSED');
create table public.rto_records (
  id            uuid primary key default gen_random_uuid(),
  shipment_id   uuid not null unique references public.shipments (id) on delete cascade,
  reason_code   text,
  reason        text,
  status        public.rto_status not null default 'INITIATED',
  initiated_at  timestamptz not null default now(),
  received_at   timestamptz,
  condition     text check (condition is null or condition in ('GOOD', 'DAMAGED', 'PARTIAL', 'MISSING')),
  notes         text,
  updated_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index rto_records_status_idx on public.rto_records (status);
create trigger rto_records_updated_at before update on public.rto_records for each row execute function public.set_updated_at();

create table public.proof_of_delivery (
  id              uuid primary key default gen_random_uuid(),
  shipment_id     uuid not null unique references public.shipments (id) on delete cascade,
  receiver_name   text,
  relation        text,
  otp_verified    boolean,
  delivered_at    timestamptz,
  signature_path  text,
  photo_path      text,
  raw             jsonb,
  created_at      timestamptz not null default now()
);

create table public.shipment_notes (
  id           uuid primary key default gen_random_uuid(),
  shipment_id  uuid not null references public.shipments (id) on delete cascade,
  author_id    uuid references public.profiles (id) on delete set null,
  body         text not null check (length(body) between 1 and 5000),
  created_at   timestamptz not null default now()
);
create index shipment_notes_shipment_idx on public.shipment_notes (shipment_id, created_at desc);

-- ================================================================ notifications
create type public.notification_channel as enum ('EMAIL', 'SMS', 'WHATSAPP');
create table public.notification_templates (
  id          uuid primary key default gen_random_uuid(),
  event       text not null check (event in ('DISPATCHED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'DELAYED', 'FAILED_ATTEMPT', 'RTO')),
  channel     public.notification_channel not null,
  subject     text,
  body        text not null check (length(body) between 1 and 5000),
  is_active   boolean not null default true,
  updated_at  timestamptz not null default now(),
  unique (event, channel)
);
create trigger notification_templates_updated_at before update on public.notification_templates for each row execute function public.set_updated_at();

create table public.notification_rules (
  id                   uuid primary key default gen_random_uuid(),
  event                text not null check (event in ('DISPATCHED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'DELAYED', 'FAILED_ATTEMPT', 'RTO')),
  channel              public.notification_channel not null,
  audience             text not null check (audience in ('CUSTOMER', 'INTERNAL')),
  internal_recipients  text[] not null default '{}',
  is_enabled           boolean not null default false,
  updated_at           timestamptz not null default now(),
  unique (event, channel, audience)
);
create trigger notification_rules_updated_at before update on public.notification_rules for each row execute function public.set_updated_at();

create table public.notification_outbox (
  id                   uuid primary key default gen_random_uuid(),
  shipment_id          uuid references public.shipments (id) on delete cascade,
  event                text not null,
  channel              public.notification_channel not null,
  audience             text not null,
  recipient            text not null,
  subject              text,
  body                 text not null,
  status               text not null default 'QUEUED' check (status in ('QUEUED', 'SENT', 'FAILED', 'SKIPPED')),
  provider             text,
  provider_message_id  text,
  attempts             integer not null default 0,
  error                text,
  dedupe_key           text not null unique,
  created_at           timestamptz not null default now(),
  sent_at              timestamptz
);
create index notification_outbox_status_idx on public.notification_outbox (status, created_at);

-- Default templates (editable in the app). Placeholders: {{customer_name}}, {{awb}},
-- {{order_no}}, {{courier}}, {{status}}, {{edd}}, {{tracking_url}}, {{company_name}}, {{location}}.
insert into public.notification_templates (event, channel, subject, body) values
  ('DISPATCHED', 'EMAIL', 'Your order {{order_no}} is on its way',
   E'Hi {{customer_name}},\n\nYour order {{order_no}} has been dispatched with {{courier}} (AWB {{awb}}).\nExpected delivery: {{edd}}.\n\nTrack it here: {{tracking_url}}\n\n{{company_name}}'),
  ('OUT_FOR_DELIVERY', 'EMAIL', 'Your order {{order_no}} is out for delivery',
   E'Hi {{customer_name}},\n\nYour order {{order_no}} is out for delivery today.\n\nTrack it here: {{tracking_url}}\n\n{{company_name}}'),
  ('DELIVERED', 'EMAIL', 'Your order {{order_no}} has been delivered',
   E'Hi {{customer_name}},\n\nYour order {{order_no}} has been delivered. Thank you for shopping with us!\n\n{{company_name}}'),
  ('DELAYED', 'EMAIL', 'Update on your order {{order_no}}',
   E'Hi {{customer_name}},\n\nYour order {{order_no}} is taking longer than expected. We are following up with {{courier}}.\n\nTrack it here: {{tracking_url}}\n\n{{company_name}}'),
  ('FAILED_ATTEMPT', 'EMAIL', 'We missed you: order {{order_no}}',
   E'Hi {{customer_name}},\n\n{{courier}} tried to deliver your order {{order_no}} but could not complete the delivery. They will try again.\n\nTrack it here: {{tracking_url}}\n\n{{company_name}}'),
  ('RTO', 'EMAIL', 'Order {{order_no}} is being returned',
   E'Hi {{customer_name}},\n\nYour order {{order_no}} could not be delivered and is being returned to us. Please contact us if you still want it.\n\n{{company_name}}'),
  ('DISPATCHED', 'SMS', null, '{{company_name}}: order {{order_no}} shipped via {{courier}}, AWB {{awb}}. Track: {{tracking_url}}'),
  ('OUT_FOR_DELIVERY', 'SMS', null, '{{company_name}}: order {{order_no}} is out for delivery today. Track: {{tracking_url}}'),
  ('DELIVERED', 'SMS', null, '{{company_name}}: order {{order_no}} has been delivered. Thank you!'),
  ('DELAYED', 'SMS', null, '{{company_name}}: order {{order_no}} is delayed; we are following up. Track: {{tracking_url}}'),
  ('FAILED_ATTEMPT', 'SMS', null, '{{company_name}}: delivery attempt for order {{order_no}} failed; the courier will retry. Track: {{tracking_url}}'),
  ('RTO', 'SMS', null, '{{company_name}}: order {{order_no}} is being returned to us. Please contact us.'),
  ('DISPATCHED', 'WHATSAPP', null, E'Hi {{customer_name}}, your order *{{order_no}}* has shipped with {{courier}} (AWB {{awb}}). Track: {{tracking_url}}'),
  ('OUT_FOR_DELIVERY', 'WHATSAPP', null, E'Hi {{customer_name}}, your order *{{order_no}}* is out for delivery today. Track: {{tracking_url}}'),
  ('DELIVERED', 'WHATSAPP', null, E'Hi {{customer_name}}, your order *{{order_no}}* has been delivered. Thank you!'),
  ('DELAYED', 'WHATSAPP', null, E'Hi {{customer_name}}, your order *{{order_no}}* is delayed. We are following up. Track: {{tracking_url}}'),
  ('FAILED_ATTEMPT', 'WHATSAPP', null, E'Hi {{customer_name}}, the courier could not deliver order *{{order_no}}* today and will retry. Track: {{tracking_url}}'),
  ('RTO', 'WHATSAPP', null, E'Hi {{customer_name}}, order *{{order_no}}* is being returned to us. Reply here if you still want it.');

-- Rules start switched off: nothing is sent until an admin enables them.
insert into public.notification_rules (event, channel, audience)
select e.event, c.channel::public.notification_channel, a.audience
from (values ('DISPATCHED'), ('OUT_FOR_DELIVERY'), ('DELIVERED'), ('DELAYED'), ('FAILED_ATTEMPT'), ('RTO')) as e(event)
cross join (values ('EMAIL'), ('SMS'), ('WHATSAPP')) as c(channel)
cross join (values ('CUSTOMER'), ('INTERNAL')) as a(audience);

-- ================================================================ reports, sync runs
create table public.report_schedules (
  id           uuid primary key default gen_random_uuid(),
  report_type  text not null,
  format       text not null check (format in ('xlsx', 'csv', 'pdf')),
  frequency    text not null check (frequency in ('DAILY', 'WEEKLY')),
  recipients   text[] not null check (cardinality(recipients) between 1 and 20),
  is_enabled   boolean not null default true,
  next_run_at  timestamptz not null default now(),
  last_run_at  timestamptz,
  last_status  text,
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger report_schedules_updated_at before update on public.report_schedules for each row execute function public.set_updated_at();

create table public.sync_runs (
  id           uuid primary key default gen_random_uuid(),
  courier_id   uuid references public.couriers (id) on delete cascade,
  kind         text not null check (kind in ('POLL', 'WEBHOOK', 'TEST', 'MANUAL', 'IMPORT')),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  ok           boolean,
  processed    integer not null default 0,
  failed       integer not null default 0,
  error        text
);
create index sync_runs_courier_idx on public.sync_runs (courier_id, started_at desc);

-- ================================================================ privileges + RLS
grant select, insert, update, delete on
  public.sla_rules, public.exceptions, public.exception_notes, public.cod_records, public.rto_records,
  public.proof_of_delivery, public.shipment_notes, public.notification_templates, public.notification_rules,
  public.report_schedules
to authenticated;
grant select on public.notification_outbox, public.sync_runs to authenticated;
grant all on
  public.sla_rules, public.exceptions, public.exception_notes, public.cod_records, public.rto_records,
  public.proof_of_delivery, public.shipment_notes, public.notification_templates, public.notification_rules,
  public.notification_outbox, public.report_schedules, public.sync_runs
to service_role;

alter table public.sla_rules              enable row level security;
alter table public.exceptions             enable row level security;
alter table public.exception_notes        enable row level security;
alter table public.cod_records            enable row level security;
alter table public.rto_records            enable row level security;
alter table public.proof_of_delivery      enable row level security;
alter table public.shipment_notes         enable row level security;
alter table public.notification_templates enable row level security;
alter table public.notification_rules     enable row level security;
alter table public.notification_outbox    enable row level security;
alter table public.report_schedules       enable row level security;
alter table public.sync_runs              enable row level security;

-- Everyone on staff can read; who may write mirrors src/lib/permissions.ts.
do $$
declare
  t text;
begin
  foreach t in array array['sla_rules', 'exceptions', 'exception_notes', 'cod_records', 'rto_records',
                           'proof_of_delivery', 'shipment_notes', 'notification_templates',
                           'notification_rules', 'notification_outbox', 'report_schedules', 'sync_runs']
  loop
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_staff()))', t || '_select', t);
  end loop;
end;
$$;

-- admin only: SLA rules, notification templates/rules, report schedules
create policy sla_rules_write on public.sla_rules for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create policy notification_templates_write on public.notification_templates for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create policy notification_rules_write on public.notification_rules for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create policy report_schedules_write on public.report_schedules for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

-- exceptions: worked by admin, dispatch, sales; deleted by admin
create policy exceptions_insert on public.exceptions for insert to authenticated
  with check ((select public.has_role('admin', 'dispatch', 'sales')));
create policy exceptions_update on public.exceptions for update to authenticated
  using ((select public.has_role('admin', 'dispatch', 'sales'))) with check ((select public.has_role('admin', 'dispatch', 'sales')));
create policy exceptions_delete on public.exceptions for delete to authenticated
  using ((select public.has_role('admin')));
create policy exception_notes_insert on public.exception_notes for insert to authenticated
  with check ((select public.has_role('admin', 'dispatch', 'sales')) and author_id = (select auth.uid()));
create policy exception_notes_delete on public.exception_notes for delete to authenticated
  using ((select public.has_role('admin')) or author_id = (select auth.uid()));

-- shipment notes: anyone who works shipments (not management)
create policy shipment_notes_insert on public.shipment_notes for insert to authenticated
  with check ((select public.has_role('admin', 'dispatch', 'sales')) and author_id = (select auth.uid()));
create policy shipment_notes_delete on public.shipment_notes for delete to authenticated
  using ((select public.has_role('admin')) or author_id = (select auth.uid()));

-- COD, returns, POD: admin + dispatch
create policy cod_records_write on public.cod_records for all to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));
create policy rto_records_write on public.rto_records for all to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));
create policy proof_of_delivery_write on public.proof_of_delivery for all to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));

-- ================================================================ audit triggers for new tables
do $$
declare
  t text;
begin
  foreach t in array array['sla_rules', 'exceptions', 'exception_notes', 'cod_records', 'rto_records',
                           'proof_of_delivery', 'shipment_notes', 'notification_templates',
                           'notification_rules', 'report_schedules']
  loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I
         for each row execute function public.audit_row_change()',
      t || '_audit', t);
  end loop;
end;
$$;

-- ================================================================ functions
-- Row audit can be switched off for one transaction (bulk demo-data removal writes a single
-- audit entry from the app instead of one per deleted row).
create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  old_row jsonb;
  new_row jsonb;
  redacted text[] := array['credentials_encrypted', 'webhook_secret_encrypted', 'raw_payload'];
  k text;
begin
  if actor is null or current_setting('app.skip_audit', true) = 'on' then
    return coalesce(new, old);
  end if;

  if tg_op in ('UPDATE', 'DELETE') then old_row := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then new_row := to_jsonb(new); end if;

  foreach k in array redacted loop
    if old_row ? k then old_row := old_row - k; end if;
    if new_row ? k then new_row := new_row - k; end if;
  end loop;

  if tg_op = 'UPDATE' and (old_row - 'updated_at') = (new_row - 'updated_at') then
    return new;
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after)
  values (actor, 'user', lower(tg_op), tg_table_name, coalesce(new_row ->> 'id', old_row ->> 'id'), old_row, new_row);
  return coalesce(new, old);
end;
$$;

-- Remove demo data (admin only). Real rows (is_demo = false) are never touched.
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
begin
  if not public.has_role('admin') then
    raise exception 'only admins can remove demo data' using errcode = '42501';
  end if;
  perform set_config('app.skip_audit', 'on', true);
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
          jsonb_build_object('shipments', n_shipments, 'customers', n_customers, 'products', n_products));
  return jsonb_build_object('shipments', n_shipments, 'customers', n_customers, 'products', n_products);
end;
$$;
revoke all on function public.remove_demo_data() from public, anon;
grant execute on function public.remove_demo_data() to authenticated, service_role;

-- Dashboard / report aggregates. SECURITY INVOKER: RLS applies to the caller.
-- The period filters on when the shipment was created (booked) in the app.
create or replace function public.dashboard_kpis(from_ts timestamptz, to_ts timestamptz)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with s as (
    select * from public.shipments where created_at >= from_ts and created_at < to_ts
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
  select (s.created_at at time zone tz)::date, count(*), count(*) filter (where s.current_status = 'DELIVERED')
  from public.shipments s
  where s.created_at >= from_ts and s.created_at < to_ts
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
  where s.created_at >= from_ts and s.created_at < to_ts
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
  where s.created_at >= from_ts and s.created_at < to_ts
  group by 1, 2
  order by 3 desc
$$;

revoke all on function public.dashboard_kpis(timestamptz, timestamptz) from public, anon;
revoke all on function public.shipments_per_day(timestamptz, timestamptz, text) from public, anon;
revoke all on function public.courier_performance(timestamptz, timestamptz, boolean) from public, anon;
revoke all on function public.region_breakdown(timestamptz, timestamptz) from public, anon;
grant execute on function public.dashboard_kpis(timestamptz, timestamptz) to authenticated, service_role;
grant execute on function public.shipments_per_day(timestamptz, timestamptz, text) to authenticated, service_role;
grant execute on function public.courier_performance(timestamptz, timestamptz, boolean) to authenticated, service_role;
grant execute on function public.region_breakdown(timestamptz, timestamptz) to authenticated, service_role;

-- ================================================================ Storage, Realtime, cron (Supabase only)
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values
      ('branding', 'branding', true, 2097152, array['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp']),
      ('labels', 'labels', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg']),
      ('pods', 'pods', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
    on conflict (id) do nothing;
  end if;

  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.shipments, public.tracking_events, public.exceptions;
  end if;

  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('scan-exceptions', '*/30 * * * *', $cmd$select public.invoke_cron_route('scan-exceptions')$cmd$);
    perform cron.schedule('send-notifications', '*/5 * * * *', $cmd$select public.invoke_cron_route('send-notifications')$cmd$);
    perform cron.schedule('run-reports', '5 * * * *', $cmd$select public.invoke_cron_route('run-reports')$cmd$);
  end if;
end;
$$;
