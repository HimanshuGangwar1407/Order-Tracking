-- Phase 1: aggregate helpers for the dashboard. SECURITY INVOKER, so RLS applies to the caller.

create or replace function public.shipment_status_summary(since timestamptz default null)
returns table (status public.shipment_status, total bigint, delayed bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select s.current_status, count(*), count(*) filter (where s.is_delayed)
  from public.shipments s
  where since is null or s.dispatched_at >= since
  group by s.current_status
$$;

revoke all on function public.shipment_status_summary(timestamptz) from public, anon;
grant execute on function public.shipment_status_summary(timestamptz) to authenticated, service_role;
