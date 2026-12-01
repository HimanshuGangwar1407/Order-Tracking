-- Test mode removed at the user's request (2026-12-01): every booking, pickup, manifest and pickup-address
-- registration goes to the courier's live API. A confirmation dialog (price + courier) stays before
-- every booking. No test-mode shipments existed when this was applied.
alter table public.app_settings drop column if exists test_mode;
alter table public.shipments drop column if exists is_test;
