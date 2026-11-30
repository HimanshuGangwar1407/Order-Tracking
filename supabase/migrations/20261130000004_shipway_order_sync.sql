-- Import new Shipway orders as shipments every 15 minutes (route /api/cron/sync-shipway-orders,
-- src/server/imports/shipway-orders.ts). Runs at :07, :22, :37, :52 so it doesn't coincide with
-- poll-tracking (:00, :15, …); new shipments are then tracked by the next poll.
-- pg_cron / pg_net exist on Supabase, not in the PGlite test database: only schedule when available.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    perform cron.schedule(
      'sync-shipway-orders',
      '7-59/15 * * * *',
      $cmd$select public.invoke_cron_route('sync-shipway-orders')$cmd$
    );
  end if;
end;
$$;
