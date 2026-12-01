-- The account that pays a shipment's COD is the aggregator it was booked through (Shipway), else
-- the courier itself: a Shipway-booked parcel carried by Ekart is remitted by Shipway. The
-- expected remittance date therefore uses the payer's cycle.
create or replace function public.cod_mark_collected()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  at timestamptz;
begin
  if new.payment_type = 'COD' and new.current_status = 'DELIVERED'
     and (tg_op = 'INSERT' or old.current_status is distinct from 'DELIVERED') then
    at := coalesce(new.delivered_at, new.current_status_at, now());
    update public.cod_records r
       set status = 'COLLECTED',
           collected_at = coalesce(r.collected_at, at),
           expected_remittance_on = coalesce(r.expected_remittance_on,
             public.cod_expected_on(coalesce(new.aggregator_courier_id, new.courier_id), coalesce(r.collected_at, at)))
     where r.shipment_id = new.id and r.status = 'PENDING';
  end if;
  return new;
end;
$$;

-- Re-date COD still owed by the payer's cycle (only differs where a courier has its own cycle).
update public.cod_records r
   set expected_remittance_on = public.cod_expected_on(coalesce(s.aggregator_courier_id, s.courier_id), r.collected_at)
  from public.shipments s
 where s.id = r.shipment_id and r.status = 'COLLECTED' and r.collected_at is not null;
