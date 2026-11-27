-- Phase 1: role helpers, profile creation, privileges and Row Level Security.
--
-- Permission matrix (docs/ARCHITECTURE.md §4):
--   read shipment data ............ admin, dispatch, sales, management
--   create/edit shipments ......... admin, dispatch
--   delete ........................ admin
--   couriers/settings/users ....... admin (credential columns: service role only)
--   audit log read ................ admin, management

-- ---------------------------------------------------------------- helpers
create or replace function public.current_user_role()
returns public.user_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.is_active
$$;

create or replace function public.has_role(variadic roles public.user_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_user_role() = any (roles), false)
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_user_role() is not null
$$;

revoke all on function public.current_user_role() from public, anon;
revoke all on function public.has_role(public.user_role[]) from public, anon;
revoke all on function public.is_staff() from public, anon;
grant execute on function public.current_user_role() to authenticated;
grant execute on function public.has_role(public.user_role[]) to authenticated;
grant execute on function public.is_staff() to authenticated;

-- ---------------------------------------------------------------- profile on sign-up
-- Users are created by an admin (invite) with app_metadata.role set by the server using the
-- secret key. app_metadata cannot be set by end users. A user without a valid role gets an
-- inactive profile and therefore no access.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested text := new.raw_app_meta_data ->> 'role';
  valid_role boolean := coalesce(requested in ('admin', 'dispatch', 'sales', 'management'), false);
begin
  insert into public.profiles (id, email, full_name, role, is_active)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when valid_role then requested::public.user_role else 'sales' end,
    valid_role
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- explicit privileges
-- Grant explicitly rather than relying on project defaults; RLS does the row filtering.
revoke all on all tables in schema public from anon;

grant select, insert, update, delete on
  public.profiles, public.app_settings, public.customers, public.products,
  public.shipments, public.shipment_items, public.tracking_events
to authenticated;
grant select on public.audit_log to authenticated;

-- couriers: secrets are hidden by column privileges.
revoke all on public.couriers from authenticated;
grant select (id, code, name, adapter_key, is_enabled, settings, last_sync_at, last_success_at,
              last_error, last_error_at, created_at, updated_at)
  on public.couriers to authenticated;
grant update (name, is_enabled, settings) on public.couriers to authenticated;

grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ---------------------------------------------------------------- RLS
alter table public.profiles        enable row level security;
alter table public.app_settings    enable row level security;
alter table public.couriers        enable row level security;
alter table public.customers       enable row level security;
alter table public.products        enable row level security;
alter table public.shipments       enable row level security;
alter table public.shipment_items  enable row level security;
alter table public.tracking_events enable row level security;
alter table public.audit_log       enable row level security;

-- profiles: staff can see colleagues (assignee pickers); users can always read their own row
-- (so the app can show "account inactive"); only admins change profiles.
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_staff()));
create policy profiles_admin_update on public.profiles for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

-- app_settings
create policy app_settings_select on public.app_settings for select to authenticated
  using ((select public.is_staff()));
create policy app_settings_admin_update on public.app_settings for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

-- couriers
create policy couriers_select on public.couriers for select to authenticated
  using ((select public.is_staff()));
create policy couriers_admin_update on public.couriers for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

-- customers / products / shipments / items / events share one pattern.
create policy customers_select on public.customers for select to authenticated
  using ((select public.is_staff()));
create policy customers_insert on public.customers for insert to authenticated
  with check ((select public.has_role('admin', 'dispatch')));
create policy customers_update on public.customers for update to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));
create policy customers_delete on public.customers for delete to authenticated
  using ((select public.has_role('admin')));

create policy products_select on public.products for select to authenticated
  using ((select public.is_staff()));
create policy products_insert on public.products for insert to authenticated
  with check ((select public.has_role('admin', 'dispatch')));
create policy products_update on public.products for update to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));
create policy products_delete on public.products for delete to authenticated
  using ((select public.has_role('admin')));

create policy shipments_select on public.shipments for select to authenticated
  using ((select public.is_staff()));
create policy shipments_insert on public.shipments for insert to authenticated
  with check ((select public.has_role('admin', 'dispatch')));
create policy shipments_update on public.shipments for update to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));
create policy shipments_delete on public.shipments for delete to authenticated
  using ((select public.has_role('admin')));

create policy shipment_items_select on public.shipment_items for select to authenticated
  using ((select public.is_staff()));
create policy shipment_items_insert on public.shipment_items for insert to authenticated
  with check ((select public.has_role('admin', 'dispatch')));
create policy shipment_items_update on public.shipment_items for update to authenticated
  using ((select public.has_role('admin', 'dispatch'))) with check ((select public.has_role('admin', 'dispatch')));
create policy shipment_items_delete on public.shipment_items for delete to authenticated
  using ((select public.has_role('admin', 'dispatch')));

create policy tracking_events_select on public.tracking_events for select to authenticated
  using ((select public.is_staff()));
-- Manual events (e.g. a phone confirmation from the courier) by admin/dispatch.
create policy tracking_events_insert on public.tracking_events for insert to authenticated
  with check ((select public.has_role('admin', 'dispatch')) and source = 'MANUAL');
create policy tracking_events_delete on public.tracking_events for delete to authenticated
  using ((select public.has_role('admin')));

-- audit_log: read-only for admin and management; rows are written by triggers / service role.
create policy audit_log_select on public.audit_log for select to authenticated
  using ((select public.has_role('admin', 'management')));
