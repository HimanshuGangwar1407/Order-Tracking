-- Correct analytics data sources (ANALYTICS_AUDIT.md): website orders from Shopify, delivery data from
-- the couriers, shipments matched to Shopify orders (many shipments → one order), refunds on their own
-- dates, product mapping for phone orders, and a sync log. Additive only.

-- ---------------------------------------------------------------- Shopify: as ordered, test flag, refunds
alter table public.shopify_orders
  add column is_test            boolean not null default false,
  -- As ordered (not reduced by later refunds): Σ original unit price × quantity, and all discounts.
  add column gross_sales        numeric(12,2),
  add column discounts_ordered  numeric(12,2),
  add column shipping_ordered   numeric(12,2),
  -- Tracking numbers on the order's fulfillments (AWBs), with the carrier Shopify names.
  add column fulfillment_awbs   text[] not null default '{}',
  add column fulfillment_tracking jsonb not null default '[]'::jsonb,
  add column refunded_total     numeric(12,2) not null default 0;
create index shopify_orders_awbs_idx on public.shopify_orders using gin (fulfillment_awbs);

alter table public.shopify_order_items
  add column fulfilled_qty  integer,
  add column current_qty    integer;

create table public.shopify_refunds (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references public.shopify_orders (id) on delete cascade,
  shopify_refund_id bigint not null unique,
  refunded_at       timestamptz not null,
  amount            numeric(12,2) not null default 0,
  note              text,
  created_at        timestamptz not null default now()
);
create index shopify_refunds_order_idx on public.shopify_refunds (order_id);
create index shopify_refunds_at_idx on public.shopify_refunds (refunded_at);

create table public.shopify_refund_items (
  id             uuid primary key default gen_random_uuid(),
  refund_id      uuid not null references public.shopify_refunds (id) on delete cascade,
  shopify_line_id bigint,
  sku            text,
  product_title  text,
  quantity       integer not null default 0,
  amount         numeric(12,2) not null default 0
);
create index shopify_refund_items_refund_idx on public.shopify_refund_items (refund_id);

-- ---------------------------------------------------------------- shipments found on Shopify fulfillments
alter table public.shipments drop constraint shipments_source_check;
alter table public.shipments add constraint shipments_source_check
  check (source in ('manual', 'spreadsheet', 'awb_list', 'report', 'shipway', 'delhivery', 'ekart', 'demo', 'shopify', 'fulfillment'));

-- ---------------------------------------------------------------- shipment ↔ Shopify order links
-- One row per shipment that was matched (or deliberately left unmatched). Several shipments may point
-- at one order (split shipments). manual = decided by a person: never overwritten by a sync.
create table public.order_links (
  shipment_id       uuid primary key references public.shipments (id) on delete cascade,
  shopify_order_id  uuid references public.shopify_orders (id) on delete cascade,
  method            text not null check (method in ('AWB', 'ORDER_NO', 'PROBABLE', 'MANUAL')),
  status            text not null check (status in ('CONFIRMED', 'PROBABLE', 'REJECTED')),
  manual            boolean not null default false,
  note              text,
  decided_by        uuid references public.profiles (id) on delete set null,
  decided_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (status = 'REJECTED' or shopify_order_id is not null)
);
create index order_links_order_idx on public.order_links (shopify_order_id);
create trigger order_links_updated_at before update on public.order_links for each row execute function public.set_updated_at();
create trigger order_links_audit after insert or update or delete on public.order_links for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------- phone-order product descriptions → products
create table public.product_mappings (
  id              uuid primary key default gen_random_uuid(),
  description_key text not null unique check (length(description_key) between 1 and 300),
  description     text not null,
  sku             text,
  product_title   text not null,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger product_mappings_updated_at before update on public.product_mappings for each row execute function public.set_updated_at();
create trigger product_mappings_audit after insert or update or delete on public.product_mappings for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------- PIN code → city / state (looked up once)
create table public.pincode_directory (
  pincode     text primary key check (pincode ~ '^[1-9][0-9]{5}$'),
  city        text,
  state       text,
  source      text not null,
  fetched_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- analytics sync log
create table public.analytics_sync_log (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('REBUILD', 'AUTO')),
  range_from  date,
  range_to    date,
  ok          boolean not null,
  message     text not null,
  details     jsonb not null default '{}'::jsonb,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index analytics_sync_log_created_idx on public.analytics_sync_log (created_at desc);

-- ---------------------------------------------------------------- privileges + RLS
grant select on public.shopify_refunds, public.shopify_refund_items, public.order_links, public.product_mappings, public.pincode_directory, public.analytics_sync_log to authenticated;
grant all on public.shopify_refunds, public.shopify_refund_items, public.order_links, public.product_mappings, public.pincode_directory, public.analytics_sync_log to service_role;
alter table public.shopify_refunds      enable row level security;
alter table public.shopify_refund_items enable row level security;
alter table public.order_links          enable row level security;
alter table public.product_mappings     enable row level security;
alter table public.pincode_directory    enable row level security;
alter table public.analytics_sync_log   enable row level security;
-- Staff read; every write goes through the server (service role) after a permission check.
create policy shopify_refunds_select on public.shopify_refunds for select to authenticated using ((select public.is_staff()));
create policy shopify_refund_items_select on public.shopify_refund_items for select to authenticated using ((select public.is_staff()));
create policy order_links_select on public.order_links for select to authenticated using ((select public.is_staff()));
create policy product_mappings_select on public.product_mappings for select to authenticated using ((select public.is_staff()));
create policy pincode_directory_select on public.pincode_directory for select to authenticated using (true);
create policy analytics_sync_log_select on public.analytics_sync_log for select to authenticated using ((select public.has_role('admin', 'management')));
