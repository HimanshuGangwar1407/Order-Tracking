-- Shopify: orders and customers from the store (webhooks + 15-minute backup sync), box presets
-- for Send a Parcel, a sync / webhook log, and a 10-minute cache for courier rate quotes.

-- ---------------------------------------------------------------- orders
create table public.shopify_orders (
  id                     uuid primary key default gen_random_uuid(),
  shopify_id             bigint not null unique,           -- numeric part of gid://shopify/Order/<id>
  name                   text not null,                    -- "#1001"
  order_number           integer,
  ordered_at             timestamptz not null,             -- Shopify createdAt
  shopify_updated_at     timestamptz not null,
  financial_status       text,                             -- PAID, PENDING, ... (displayFinancialStatus)
  fulfillment_status     text,                             -- UNFULFILLED, FULFILLED, ... (displayFulfillmentStatus)
  payment_gateways       text[] not null default '{}',
  payment_type           text not null check (payment_type in ('PREPAID', 'COD')),
  currency               char(3) not null default 'INR',
  subtotal               numeric(12,2),
  total                  numeric(12,2) not null default 0,
  cod_amount             numeric(12,2),
  tags                   text[] not null default '{}',
  note                   text,
  cancelled_at           timestamptz,
  -- Customer and shipping address (protected customer data: staff only, see RLS below)
  customer_name          text,
  email                  text,
  phone                  text,
  address1               text,
  address2               text,
  city                   text,
  state                  text,
  postal_code            text,
  country                char(2),
  total_weight_kg        numeric(10,3),
  -- The shipment it was booked as (Send a Parcel), or matched by order number (Shipway import).
  shipment_id            uuid references public.shipments (id) on delete set null,
  fulfillment_pushed_at  timestamptz,
  fulfillment_error      text,
  raw                    jsonb,
  synced_at              timestamptz not null default now(),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index shopify_orders_ordered_idx on public.shopify_orders (ordered_at desc);
create index shopify_orders_shipment_idx on public.shopify_orders (shipment_id) where shipment_id is not null;
create index shopify_orders_unshipped_idx on public.shopify_orders (ordered_at desc) where shipment_id is null and cancelled_at is null;
create index shopify_orders_phone_idx on public.shopify_orders (phone);
create index shopify_orders_pin_idx on public.shopify_orders (postal_code);
create trigger shopify_orders_updated_at before update on public.shopify_orders for each row execute function public.set_updated_at();

create table public.shopify_order_items (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null references public.shopify_orders (id) on delete cascade,
  shopify_line_id  bigint not null,
  product_title    text not null,
  variant_title    text,
  sku              text,
  quantity         integer not null check (quantity >= 0),
  unit_price       numeric(12,2) not null default 0,
  unit_weight_kg   numeric(10,3),
  unique (order_id, shopify_line_id)
);

-- ---------------------------------------------------------------- box presets (Send a Parcel)
create table public.box_presets (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(name) between 1 and 40),
  length_cm   numeric(6,1) not null check (length_cm > 0 and length_cm <= 500),
  width_cm    numeric(6,1) not null check (width_cm > 0 and width_cm <= 500),
  height_cm   numeric(6,1) not null check (height_cm > 0 and height_cm <= 500),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index box_presets_name on public.box_presets (lower(name));
create trigger box_presets_updated_at before update on public.box_presets for each row execute function public.set_updated_at();
insert into public.box_presets (name, length_cm, width_cm, height_cm, sort_order) values
  ('Small', 20, 15, 10, 1),
  ('Medium', 30, 25, 15, 2),
  ('Large', 40, 30, 25, 3);

-- ---------------------------------------------------------------- connection state + log
-- One row: where the backup sync is, and what the last connection test saw.
create table public.shopify_state (
  id                      boolean primary key default true check (id),
  shop_name               text,
  shop_domain             text,
  sync_cursor             timestamptz,      -- orders updated at or after this are read next
  last_sync_at            timestamptz,
  last_sync_ok            boolean,
  last_error              text,
  initial_import_days     integer check (initial_import_days in (7, 30, 90)),
  import_since            timestamptz,      -- only orders created since the first-import date
  initial_import_done_at  timestamptz,
  webhooks_registered_at  timestamptz,
  updated_at              timestamptz not null default now()
);
insert into public.shopify_state (id) values (true);
create trigger shopify_state_updated_at before update on public.shopify_state for each row execute function public.set_updated_at();

create table public.shopify_sync_log (
  id          bigint generated always as identity primary key,
  kind        text not null check (kind in ('WEBHOOK', 'SYNC', 'CRON', 'IMPORT', 'TEST', 'WEBHOOK_SETUP', 'FULFILLMENT')),
  topic       text,
  ok          boolean not null,
  message     text,
  orders      integer not null default 0,
  details     jsonb,
  created_at  timestamptz not null default now()
);
create index shopify_sync_log_recent on public.shopify_sync_log (created_at desc);

-- Each webhook delivery once (X-Shopify-Webhook-Id): Shopify retries and may send duplicates.
create table public.shopify_webhook_deliveries (
  webhook_id    text primary key,
  topic         text not null,
  shopify_id    bigint,
  received_at   timestamptz not null default now(),
  processed_at  timestamptz,
  error         text
);

-- ---------------------------------------------------------------- rate quote cache (10 minutes)
create table public.rate_quote_cache (
  key         text primary key,
  result      jsonb not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
create index rate_quote_cache_expiry on public.rate_quote_cache (expires_at);

-- ---------------------------------------------------------------- privileges + RLS
grant select on public.shopify_orders, public.shopify_order_items, public.box_presets, public.shopify_state, public.shopify_sync_log to authenticated;
grant insert, update, delete on public.box_presets to authenticated;
grant all on public.shopify_orders, public.shopify_order_items, public.box_presets, public.shopify_state, public.shopify_sync_log, public.shopify_webhook_deliveries, public.rate_quote_cache to service_role;
grant usage on sequence public.shopify_sync_log_id_seq to service_role;

alter table public.shopify_orders             enable row level security;
alter table public.shopify_order_items        enable row level security;
alter table public.box_presets                enable row level security;
alter table public.shopify_state              enable row level security;
alter table public.shopify_sync_log           enable row level security;
alter table public.shopify_webhook_deliveries enable row level security;
alter table public.rate_quote_cache           enable row level security;

-- Orders hold customers' names, addresses, phones and emails: signed-in staff only (never anon).
-- Written only by the server (service role): webhooks, sync and booking.
create policy shopify_orders_select on public.shopify_orders for select to authenticated using ((select public.is_staff()));
create policy shopify_order_items_select on public.shopify_order_items for select to authenticated using ((select public.is_staff()));
create policy box_presets_select on public.box_presets for select to authenticated using ((select public.is_staff()));
create policy box_presets_write on public.box_presets for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
-- Connection state and the log are for Settings (admin).
create policy shopify_state_select on public.shopify_state for select to authenticated using ((select public.has_role('admin')));
create policy shopify_sync_log_select on public.shopify_sync_log for select to authenticated using ((select public.has_role('admin')));
-- shopify_webhook_deliveries and rate_quote_cache: no policies (service role only).

create trigger shopify_orders_audit after insert or update or delete on public.shopify_orders for each row execute function public.audit_row_change();
create trigger box_presets_audit after insert or update or delete on public.box_presets for each row execute function public.audit_row_change();

-- Shipments booked from a Shopify order (Send a Parcel) say so.
alter table public.shipments drop constraint shipments_source_check;
alter table public.shipments add constraint shipments_source_check
  check (source in ('manual', 'spreadsheet', 'awb_list', 'report', 'shipway', 'delhivery', 'ekart', 'demo', 'shopify'));
