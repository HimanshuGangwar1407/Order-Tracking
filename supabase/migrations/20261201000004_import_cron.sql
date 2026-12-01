-- Automatic import: one pg_cron job for every courier replaces the Shipway-only one.
-- Apply together with the deploy that adds /api/cron/import-shipments.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'sync-shipway-orders') then
      perform cron.unschedule('sync-shipway-orders');
    end if;
    perform cron.schedule('import-shipments', '7-59/15 * * * *', $cmd$select public.invoke_cron_route('import-shipments')$cmd$);
  end if;
end;
$$;
