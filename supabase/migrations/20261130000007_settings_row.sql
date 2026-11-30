-- app_settings is a single row edited in Settings (UPDATE only; there is no INSERT policy).
insert into public.app_settings (id) values (true) on conflict (id) do nothing;
