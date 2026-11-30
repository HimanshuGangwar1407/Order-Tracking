-- Phase 2: courier webhook inbox, scheduled tracking polling, Ekart courier.

-- ---------------------------------------------------------------- webhook_events
-- Every webhook request is stored (verified or not) before processing, so nothing is lost and
-- unverified requests can be inspected. Service role only: no grants/policies for app users.
create table public.webhook_events (
  id               uuid primary key default gen_random_uuid(),
  courier_id       uuid references public.couriers (id) on delete set null,
  courier_code     text not null,
  received_at      timestamptz not null default now(),
  signature_valid  boolean not null,
  -- Request headers minus cookies/authorization.
  headers          jsonb not null default '{}'::jsonb,
  -- Exact body as received (needed to check HMAC signatures) and its JSON form when valid.
  raw_body         text not null,
  payload          jsonb,
  -- sha256(courier_code || body): the same delivery received twice is stored once.
  dedupe_key       text not null unique,
  processed_at     timestamptz,
  updates_applied  integer,
  error            text
);
create index webhook_events_received_idx on public.webhook_events (received_at desc);
create index webhook_events_courier_idx on public.webhook_events (courier_code, received_at desc);
alter table public.webhook_events enable row level security;
revoke all on public.webhook_events from anon, authenticated;
grant all on public.webhook_events to service_role;

-- ---------------------------------------------------------------- polling trigger
-- pg_cron runs this every 15 minutes; it POSTs to the app's protected cron route via pg_net.
-- The app URL and the shared secret live in Supabase Vault (never in migrations):
--   select vault.create_secret('https://<app-domain>', 'app_url');
--   select vault.create_secret('<same value as CRON_SECRET>', 'cron_secret');
-- Until both exist the function does nothing.
create or replace function public.invoke_cron_route(job text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  app_url    text;
  secret     text;
  request_id bigint;
begin
  if job !~ '^[a-z0-9-]+$' then
    raise exception 'invalid cron job name %', job;
  end if;
  select decrypted_secret into app_url from vault.decrypted_secrets where name = 'app_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'cron_secret';
  if app_url is null or secret is null then
    raise log 'invoke_cron_route(%): vault secrets app_url / cron_secret not set, skipping', job;
    return null;
  end if;
  select net.http_post(
    url := rtrim(app_url, '/') || '/api/cron/' || job,
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) into request_id;
  return request_id;
end;
$$;
revoke all on function public.invoke_cron_route(text) from public, anon, authenticated;

-- pg_cron / pg_net exist on Supabase, not in the PGlite test database: only schedule when available.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule(
      'poll-tracking',
      '*/15 * * * *',
      $cmd$select public.invoke_cron_route('poll-tracking')$cmd$
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------- Ekart
insert into public.couriers (code, name, adapter_key, is_enabled)
values ('ekart', 'Ekart', 'ekart', true)
on conflict (code) do nothing;
