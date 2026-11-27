-- Phase 1: audit trail for user actions.
-- Every insert/update/delete made with a signed-in user's session is recorded. Changes made by
-- the system (polling, webhooks, seed) run with the secret key, have no auth.uid(), and are
-- recorded elsewhere (tracking_events, sync runs). Server code that acts on a user's behalf with
-- the secret key writes audit rows explicitly (src/server/audit).

create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  old_row jsonb;
  new_row jsonb;
  redacted text[] := array['credentials_encrypted', 'webhook_secret_encrypted', 'raw_payload'];
  k text;
begin
  if actor is null then
    return coalesce(new, old);
  end if;

  if tg_op in ('UPDATE', 'DELETE') then old_row := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then new_row := to_jsonb(new); end if;

  foreach k in array redacted loop
    if old_row ? k then old_row := old_row - k; end if;
    if new_row ? k then new_row := new_row - k; end if;
  end loop;

  -- Skip no-op updates (e.g. only updated_at changed).
  if tg_op = 'UPDATE' and (old_row - 'updated_at') = (new_row - 'updated_at') then
    return new;
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after)
  values (
    actor,
    'user',
    lower(tg_op),
    tg_table_name,
    coalesce(new_row ->> 'id', old_row ->> 'id'),
    old_row,
    new_row
  );
  return coalesce(new, old);
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['profiles', 'app_settings', 'couriers', 'customers', 'products',
                           'shipments', 'shipment_items', 'tracking_events']
  loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I
         for each row execute function public.audit_row_change()',
      t || '_audit', t);
  end loop;
end;
$$;
