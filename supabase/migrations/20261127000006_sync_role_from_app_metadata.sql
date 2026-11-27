-- Fix: Supabase Auth inserts auth.users first and sets app_metadata (incl. our `role`) in a
-- separate UPDATE, so the INSERT trigger alone never saw the role and created inactive profiles.
-- Sync the profile whenever app_metadata.role changes. app_metadata can only be written with the
-- secret key (admin invite / seed), never by end users, so trusting it here is safe.

create or replace function public.sync_profile_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested text := new.raw_app_meta_data ->> 'role';
begin
  if requested is distinct from (old.raw_app_meta_data ->> 'role')
     and requested in ('admin', 'dispatch', 'sales', 'management') then
    update public.profiles
       set role = requested::public.user_role,
           is_active = true
     where id = new.id;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_role_changed
  after update of raw_app_meta_data on auth.users
  for each row execute function public.sync_profile_role();

-- Repair profiles created before this fix (inactive, but with a valid role in app_metadata).
update public.profiles p
   set role = (u.raw_app_meta_data ->> 'role')::public.user_role,
       is_active = true
  from auth.users u
 where u.id = p.id
   and not p.is_active
   and u.raw_app_meta_data ->> 'role' in ('admin', 'dispatch', 'sales', 'management');
