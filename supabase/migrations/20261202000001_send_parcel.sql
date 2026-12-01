-- Send a Parcel: pickup addresses, saved receivers, rate cards, booking / pickup / manifest
-- details on shipments, and the test-mode switch.

-- ---------------------------------------------------------------- pickup addresses
create table public.pickup_addresses (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(name) between 1 and 80),
  contact_name  text not null check (length(contact_name) between 1 and 120),
  phone         text not null check (length(phone) between 6 and 20),
  email         text,
  address1      text not null check (length(address1) between 1 and 300),
  address2      text,
  city          text not null,
  state         text not null,
  postal_code   text not null check (postal_code ~ '^[0-9]{6}$'),
  country       char(2) not null default 'IN',
  gstin         text check (gstin is null or gstin ~ '^[0-9A-Z]{15}$'),
  is_default    boolean not null default false,
  is_active     boolean not null default true,
  -- Per courier: how this address is known there, e.g.
  -- {"shipway": {"ref": "110452", "registered_at": "..."}, "delhivery": {"ref": "Roorkee WH", ...}}
  registrations jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index pickup_addresses_one_default on public.pickup_addresses (is_default) where is_default;
create unique index pickup_addresses_name on public.pickup_addresses (lower(name));
create trigger pickup_addresses_updated_at before update on public.pickup_addresses for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- saved receivers
create table public.receivers (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(name) between 1 and 120),
  phone         text not null check (length(phone) between 6 and 20),
  email         text,
  address1      text not null,
  address2      text,
  city          text not null,
  state         text,
  postal_code   text not null,
  country       char(2) not null default 'IN',
  last_used_at  timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index receivers_identity on public.receivers (phone, postal_code, lower(name));
create index receivers_recent on public.receivers (last_used_at desc);
create trigger receivers_updated_at before update on public.receivers for each row execute function public.set_updated_at();

-- Saved products remember their unit value for the next parcel.
alter table public.products add column unit_value numeric(12,2) check (unit_value is null or unit_value >= 0);

-- ---------------------------------------------------------------- rate cards (fallback quotes)
-- One per courier: price by zone and weight slab, plus COD / fuel / GST rules. Used when a
-- courier's rate API fails, and for delivery days when the API gives none.
create table public.rate_cards (
  id              uuid primary key default gen_random_uuid(),
  courier_id      uuid not null unique references public.couriers (id) on delete cascade,
  -- [{zone, min_kg, max_kg, price, extra_per_kg?, days?}]
  slabs           jsonb not null check (jsonb_typeof(slabs) = 'array'),
  cod_percent     numeric(6,3) not null default 0 check (cod_percent >= 0),
  cod_min         numeric(12,2) not null default 0 check (cod_min >= 0),
  fuel_percent    numeric(6,3) not null default 0 check (fuel_percent >= 0),
  gst_percent     numeric(6,3) not null default 18 check (gst_percent >= 0),
  uploaded_by     uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger rate_cards_updated_at before update on public.rate_cards for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- shipments: booking details
alter table public.shipments
  add column pickup_address_id   uuid references public.pickup_addresses (id) on delete set null,
  add column booked_at           timestamptz,
  add column booking_price       numeric(12,2),
  add column booking_quote       jsonb,
  add column boxes               int not null default 1 check (boxes between 1 and 50),
  add column is_fragile          boolean not null default false,
  add column pickup_status       text check (pickup_status is null or pickup_status in ('REQUESTED', 'SCHEDULED', 'PICKED_UP', 'FAILED', 'CANCELLED')),
  add column pickup_ref          text,
  add column pickup_scheduled_at timestamptz,
  add column manifest_ref        text,
  -- Booked in test mode: no real booking was made with the courier (also is_demo, so it is never
  -- polled, matched by webhooks or notified, and "Remove demo data" clears it).
  add column is_test             boolean not null default false;
create index shipments_booked_idx on public.shipments (booked_at desc) where booked_at is not null;

-- ---------------------------------------------------------------- settings
-- On by default: a booking costs real money, so it has to be switched off on purpose.
alter table public.app_settings add column test_mode boolean not null default true;

-- ---------------------------------------------------------------- privileges + RLS
grant select, insert, update, delete on public.pickup_addresses, public.receivers, public.rate_cards to authenticated;
grant all on public.pickup_addresses, public.receivers, public.rate_cards to service_role;
alter table public.pickup_addresses enable row level security;
alter table public.receivers        enable row level security;
alter table public.rate_cards       enable row level security;

create policy pickup_addresses_select on public.pickup_addresses for select to authenticated using ((select public.is_staff()));
create policy receivers_select on public.receivers for select to authenticated using ((select public.is_staff()));
create policy rate_cards_select on public.rate_cards for select to authenticated using ((select public.is_staff()));
-- Pickup addresses and rate cards: admin (Settings / Couriers). Receivers: whoever books (admin, dispatch).
create policy pickup_addresses_write on public.pickup_addresses for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create policy rate_cards_write on public.rate_cards for all to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create policy receivers_write on public.receivers for all to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));

create trigger pickup_addresses_audit after insert or update or delete on public.pickup_addresses for each row execute function public.audit_row_change();
create trigger rate_cards_audit after insert or update or delete on public.rate_cards for each row execute function public.audit_row_change();
