-- Daily COD reconciliation job. Separate from 20261201000006 so it is applied together with the
-- deploy that adds the /api/cron/cod-reconcile route (before that the route would answer 404).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- 02:40 IST: overdue COD, amount mismatches, double remittances → exceptions.
    perform cron.schedule('cod-reconcile', '10 21 * * *', $cmd$select public.invoke_cron_route('cod-reconcile')$cmd$);
  end if;
end;
$$;
