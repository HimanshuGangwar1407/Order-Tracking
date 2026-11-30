-- Switch the Delhivery courier from simulated data (mock adapter) to the real Delhivery
-- integration (src/lib/couriers/delhivery). Only touches the row while it is still simulated, and
-- removes the demo marking the seed script left in its settings.
update public.couriers
set adapter_key = 'delhivery',
    settings = settings - 'demo' - 'note',
    last_error = null,
    last_error_at = null
where code = 'delhivery' and adapter_key = 'mock';
