-- Phase 1: core tables.

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null,
  full_name   text not null default '',
  role        public.user_role not null default 'sales',
  is_active   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- app settings (single row)
create table public.app_settings (
  id            boolean primary key default true check (id),
  company_name  text not null default 'Your Company',
  brand_color   text not null default '#7c3aed' check (brand_color ~ '^#[0-9a-fA-F]{6}$'),
  logo_path     text,
  timezone      text not null default 'UTC',
  updated_at    timestamptz not null default now()
);
insert into public.app_settings (id) values (true);
create trigger app_settings_updated_at before update on public.app_settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- couriers
create table public.couriers (
  id                        uuid primary key default gen_random_uuid(),
  code                      text not null unique check (code ~ '^[a-z0-9_]+$'),
  name                      text not null,
  -- Which adapter implementation handles this courier (src/couriers/registry.ts).
  -- Normally equals `code`; set to 'mock' to drive a courier with simulated data.
  adapter_key               text not null,
  is_enabled                boolean not null default false,
  settings                  jsonb not null default '{}'::jsonb,
  -- Encrypted by the app (AES-256-GCM). Never selectable by `authenticated`.
  credentials_encrypted     text,
  webhook_secret_encrypted  text,
  last_sync_at              timestamptz,
  last_success_at           timestamptz,
  last_error                text,
  last_error_at             timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create trigger couriers_updated_at before update on public.couriers
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- customers & products
create table public.customers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  company     text,
  phone       text,
  email       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index customers_name_trgm on public.customers using gin (name extensions.gin_trgm_ops);
create index customers_phone_idx on public.customers (phone);
create trigger customers_updated_at before update on public.customers
  for each row execute function public.set_updated_at();

create table public.products (
  id          uuid primary key default gen_random_uuid(),
  sku         text not null unique,
  name        text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- shipments
create table public.shipments (
  id                  uuid primary key default gen_random_uuid(),
  -- Unguessable token for the public tracking URL /t/<token>.
  public_token        text not null unique default replace(gen_random_uuid()::text, '-', ''),
  order_no            text not null,
  invoice_no          text,
  customer_id         uuid references public.customers (id) on delete set null,

  ship_to_name        text not null,
  ship_to_phone       text,
  ship_to_email       text,
  ship_to_address1    text not null,
  ship_to_address2    text,
  ship_to_city        text not null,
  ship_to_state       text,
  ship_to_postal_code text not null,
  ship_to_country     char(2) not null check (ship_to_country ~ '^[A-Z]{2}$'),

  weight_kg           numeric(10,3) check (weight_kg is null or weight_kg > 0),
  length_cm           numeric(8,1),
  width_cm            numeric(8,1),
  height_cm           numeric(8,1),
  declared_value      numeric(12,2) check (declared_value is null or declared_value >= 0),
  currency            char(3) not null default 'INR',
  payment_type        public.payment_type not null default 'PREPAID',
  cod_amount          numeric(12,2) check (cod_amount is null or cod_amount >= 0),

  courier_id          uuid references public.couriers (id) on delete restrict,
  awb                 text,

  current_status      public.shipment_status not null default 'CREATED',
  current_status_at   timestamptz not null default now(),
  last_location       text,
  last_event_at       timestamptz,
  dispatched_at       timestamptz,
  edd                 date,
  delivered_at        timestamptz,
  is_delayed          boolean not null default false,
  attempt_count       integer not null default 0,

  next_poll_at        timestamptz,
  poll_error_count    integer not null default 0,

  created_by          uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint shipments_courier_awb_unique unique (courier_id, awb),
  constraint shipments_cod_amount check (payment_type = 'PREPAID' or cod_amount is not null)
);
create index shipments_status_idx on public.shipments (current_status);
create index shipments_courier_idx on public.shipments (courier_id);
create index shipments_dispatched_idx on public.shipments (dispatched_at desc);
create index shipments_order_no_idx on public.shipments (order_no);
create index shipments_awb_trgm on public.shipments using gin (awb extensions.gin_trgm_ops);
create index shipments_order_trgm on public.shipments using gin (order_no extensions.gin_trgm_ops);
create index shipments_invoice_trgm on public.shipments using gin (invoice_no extensions.gin_trgm_ops);
create index shipments_poll_idx on public.shipments (next_poll_at)
  where current_status not in ('DELIVERED', 'RTO_DELIVERED', 'CANCELLED');
create trigger shipments_updated_at before update on public.shipments
  for each row execute function public.set_updated_at();

create table public.shipment_items (
  id           uuid primary key default gen_random_uuid(),
  shipment_id  uuid not null references public.shipments (id) on delete cascade,
  product_id   uuid references public.products (id) on delete set null,
  sku          text not null,
  name         text not null,
  batch_no     text,
  qty          integer not null check (qty > 0),
  created_at   timestamptz not null default now()
);
create index shipment_items_shipment_idx on public.shipment_items (shipment_id);
create index shipment_items_sku_idx on public.shipment_items (sku);
create index shipment_items_batch_idx on public.shipment_items (batch_no);

-- ---------------------------------------------------------------- tracking events
create table public.tracking_events (
  id           uuid primary key default gen_random_uuid(),
  shipment_id  uuid not null references public.shipments (id) on delete cascade,
  -- NULL when the courier's raw status is not in its mapping file (shown as "unmapped").
  status       public.shipment_status,
  raw_status   text not null,
  raw_code     text,
  description  text,
  location     text,
  lat          double precision,
  lng          double precision,
  occurred_at  timestamptz not null,
  source       public.event_source not null,
  raw_payload  jsonb,
  dedupe_hash  text not null,
  created_at   timestamptz not null default now(),
  constraint tracking_events_dedupe unique (shipment_id, dedupe_hash)
);
create index tracking_events_shipment_time_idx on public.tracking_events (shipment_id, occurred_at desc);
create index tracking_events_unmapped_idx on public.tracking_events (created_at) where status is null;

-- ---------------------------------------------------------------- audit log
create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  actor_type  text not null check (actor_type in ('user', 'api_key', 'system', 'courier')),
  action      text not null,
  entity      text not null,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  meta        jsonb,
  created_at  timestamptz not null default now()
);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);
create index audit_log_actor_idx on public.audit_log (actor_id, created_at desc);
create index audit_log_time_idx on public.audit_log (created_at desc);
