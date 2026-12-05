# CLAUDE.md — Delivery Tracking & Shipment Management

## Project goal
One dashboard that shows the live status, location, history and problems of every product
shipment (dispatch → delivery, plus returns/RTO), regardless of courier, without logging into
each courier's portal. Integrates with multiple courier APIs through a Carrier Adapter layer.

Full design, schema and data flows: `docs/ARCHITECTURE.md`. How to add a courier:
`docs/ADDING_A_COURIER.md` (written in Phase 2).

## Stack (decided — do not change without asking the user)
- **Next.js (App Router) + TypeScript (strict) + Tailwind**, deployed on **Vercel**.
  No separate backend server: server logic lives in route handlers (`src/app/api/**`),
  server actions and server-only modules (`src/server/**`).
- **Supabase**: Postgres, Auth, Storage, Realtime, pg_cron, pg_net, Vault.
- **Schema/migrations: Supabase CLI SQL migrations** (`supabase/migrations/*.sql`), *not* Prisma.
  Reason: RLS policies, triggers, pg_cron jobs, Realtime publication and RPC functions are all
  SQL anyway; supabase-js + generated types gives typed queries that respect RLS. Prisma would
  connect as a privileged role and bypass RLS.
- **Validation**: zod (v4) at every boundary (forms, API, webhooks, CSV rows, adapter responses).
- **Tests**: Vitest. Unit tests colocated in `src/**` (adapters, mapping, ingest, rules).
  **DB tests** in `tests/db/` run the real migrations in **PGlite** (in-process Postgres, no
  Docker) with a tiny Supabase stub (roles, `auth.users`, `auth.uid()`), so RLS policies, triggers
  and SQL functions are tested on every `npm test`. Playwright smoke tests in Phase 7.

## Next.js 16 notes (this is newer than most training data; read `node_modules/next/dist/docs/`)
- `src/proxy.ts` replaces `middleware.ts` (export `proxy`). It only refreshes the session and
  redirects signed-out users; real authorisation happens in pages/actions and RLS.
- `params` / `searchParams` are Promises; use the global `PageProps<'/route'>` types
  (`next typegen`, run by `npm run typecheck`).
- **Cache Components is OFF** (`next.config.ts`): pages are per-user and dynamic. Don't add
  `'use cache'` without discussing it.
- `NEXT_PUBLIC_*` values are inlined at **build** time: set them in Vercel before building.
- Supabase keys use the new names: publishable key (`sb_publishable_…`) and secret key
  (`sb_secret_…`); legacy anon/service_role keys also work in the same variables.
- npm 11 blocks dependency install scripts by default (`npm install-scripts ls`); nothing we use
  currently needs them.
- **No Redis, no BullMQ, no Docker.** Background work: courier webhooks are Next.js route
  handlers; scheduled polling = pg_cron → pg_net → protected Vercel route, in small batches;
  retries via a Postgres `jobs` table (Supabase Queues/pgmq is the alternative if we outgrow it).

## Supabase project in use
- Project **"Order Tracking"** (ref `aancqrgndnnvvwardljn`, region ap-south-1, org "Amorvet").
  It is labelled *production* in Supabase and is shared by local dev and the live site.
  Couriers: Delhivery, Ekart and Shipway, all on their real adapters. **Demo data** comes only
  from `npm run seed:demo` (all rows `is_demo = true`; ~300 shipments on the three real
  courier rows with made-up AWBs). Demo shipments are never polled or refreshed against a courier
  API, never matched by webhooks and never notified. Remove them in Settings → "Remove demo data"
  (or `npm run seed:demo -- --reset` to reload). `npm run smoke` and `npm run check:pages`
  create and delete their own temporary users/shipments.
- **pg_cron jobs** (all call `invoke_cron_route`): `poll-tracking` (*/15), `import-shipments`
  (:07/:22/:37/:52; replaced `sync-shipway-orders` on 2026-12-01), `scan-exceptions` (*/30), `send-notifications` (*/5), `run-reports` (hourly :05), `cod-reconcile` (daily 02:40 IST, migration
  `20261201000008`, applied with the deploy of `feature/cod-remittance`).
- **pg_cron polling is LIVE** since 2026-11-30: job `poll-tracking` (every 15 min) calls
  `invoke_cron_route`, which POSTs to Vault `app_url` (= https://ordertracking-phi.vercel.app)
  with Vault `cron_secret` (= `CRON_SECRET`). Responses: `net._http_response`. If `CRON_SECRET`
  changes, update Vault too: `select vault.update_secret((select id from vault.secrets where
  name = 'cron_secret'), '<new>');`
- **Ekart webhook registered** via Ekart's API (id `mx2xxtgx`, topic `track_updated`) →
  https://ordertracking-phi.vercel.app/api/webhooks/ekart, secret = `EKART_WEBHOOK_SECRET`.
  Requests are stored in `webhook_events` and answered 202 but NOT applied until verification is
  implemented: inspect stored `headers`/`raw_body` to find how Ekart sends the HMAC.
- The CLI is authenticated via `npx supabase login` on this machine and the folder is linked.
- The CLI asks for consent before changing this project; agents must pass `--yes` only after
  the user has approved the change, and use `--read-only` for inspection queries.
- **Supabase Auth gotcha:** GoTrue INSERTs `auth.users` first and sets custom `app_metadata` in a
  later UPDATE. Anything derived from app_metadata must handle the UPDATE (see migration
  `..._sync_role_from_app_metadata.sql`). The PGlite harness mimics this two-step behaviour.

## Vercel project in use
- Team **Amorvet** (Pro, scope `amorvet-e31fbbd5`), project **`order_tracking`**, connected to
  GitHub `HimanshuGangwar1407/Order-Tracking` (`main` → production, auto-deploys on push).
- Production URL: https://ordertracking-phi.vercel.app. Functions run in `bom1` (Mumbai, next to
  Supabase ap-south-1) via `vercel.json`; Node 24.x via `package.json` engines.
- Supabase env vars come from the Vercel Supabase integration (resource `supabase-order-tracking`).
  `CREDENTIALS_ENCRYPTION_KEY` and `CRON_SECRET` were added manually and must equal `.env.local`
  (dev and prod share one database). Vercel CLI is logged in on this machine; folder is linked.
  Courier variables (`EKART_*`, `DELHIVERY_API_TOKEN`, `DELHIVERY_BASE_URL`) were copied from
  `.env.local` to Production + Preview as *sensitive* on 2026-11-30; change both places together.
- `npm run smoke` with `BASE_URL=https://ordertracking-phi.vercel.app` checks the live site.

## Environments
- No Docker on the dev machine → **no `supabase start`**. Development runs against a hosted
  **Supabase dev project**; production uses a **separate Supabase project**.
- Secrets: `.env.local` (dev, git-ignored) and Vercel Environment Variables (prod).
  `.env.example` lists every variable. Never commit real values.
- pg_cron in the hosted dev DB cannot reach `localhost`, so in dev trigger cron routes with
  `npm run cron:<name>` or the "Run now" buttons on the Integration Health page.

## Commands
Keep this list in sync with `package.json`. Supabase CLI commands go through
`scripts/supabase.mjs`, which loads `.env.local` and always targets the **remote** linked project
(CLI v3 defaults to a local stack we don't run).
| Command | Purpose |
|---|---|
| `npm run dev` | Next.js dev server (http://localhost:3000) |
| `npm run build` / `npm start` | Production build / serve |
| `npm run lint` / `npm run typecheck` | ESLint / `next typegen && tsc --noEmit` |
| `npm test` / `npm run test:watch` | Vitest (unit + PGlite DB tests), via `scripts/vitest.mjs`, which upper-cases the Windows drive letter first (VS Code's `c:\...` cwd otherwise loads Vitest twice: "failed to find the current suite"). Use these scripts, not bare `npx vitest` |
| `npm run check` | lint + typecheck + tests (run before every commit) |
| `npm run db:link` | Link the Supabase dev project (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`) |
| `npm run db:new -- <name>` | New migration file in `supabase/migrations/` |
| `npm run db:migrate` | Apply pending migrations to the linked project |
| `npm run db:types` | Regenerate `src/lib/supabase/database.types.ts` from the linked project (run after every migration) |
| `npm run seed:demo` (= `db:seed`) | Load ~300 demo shipments (is_demo) with timelines, PODs, COD, RTO, exceptions; `-- --reset` reloads. Refuses if demo data is already loaded |
| `npm run check:pages` | Open every page as a temporary Admin and Management user (needs a running app; `BASE_URL`) |
| `npm run admin:create` | Create/promote an admin from `ADMIN_EMAIL` + `ADMIN_PASSWORD` in `.env.local` (remove the password afterwards) |
| `npm run smoke` | End-to-end check against the real project + running app (`npm run dev` first): creates temporary per-role users + a shipment, checks RLS, Delhivery refresh, Ekart test connection (read-only; also tracks `EKART_SMOKE_TRACKING_ID` if set), cron/webhook routes and pages, then deletes everything it created |
| `npm run cron:poll` | POST `/api/cron/poll-tracking` locally with the `CRON_SECRET` header (`BASE_URL` to target another host) |
| `npm run cron:import` (alias `cron:sync-shipway`) | POST `/api/cron/import-shipments` (Shipway listing + Ekart webhook discoveries) the same way |
| `npm run cron:exceptions` / `cron:notifications` / `cron:reports` | Run the exception scan / notification sender / scheduled reports the same way |
| `npm run e2e` | Playwright click-through as Admin + Management against a running app (`BASE_URL`); temporary users and E2E-* rows are cleaned up; `E2E_REMOVE_DEMO=1` also tests Remove demo data |

## Conventions
- **Supabase clients**: `lib/supabase/browser.ts` (anon key), `lib/supabase/server.ts`
  (user session, RLS applies), `lib/supabase/admin.ts` (service role, `import 'server-only'`).
  The **service role key never reaches the browser**: no `NEXT_PUBLIC_` prefix, only imported
  from `src/server/**`, cron, webhook and `/api/v1` routes. User-facing reads/writes use the
  session client so RLS is the source of truth.
- **Roles**: `admin | dispatch | sales | management` in `profiles.role`, enforced by RLS
  (via `public.has_role(...)`) *and* checked in route handlers/actions (`requireRole`).
  Management is read-only. Sign-up is disabled; admins invite users.
- **Status model**: the 15 normalised statuses in `src/couriers/types.ts` are the only statuses
  the app reasons about. Always store `raw_status`, `raw_code` and `raw_payload` too.
  Unmapped raw statuses are stored but don't change the current status, and they are reported
  on Integration Health.
- **Couriers**: one folder per courier in `src/lib/couriers/<name>/` with `adapter.ts`
  (exports a `defineCourier(...)` definition + the adapter), `status-map.ts`, `types.ts` (zod
  schemas for the courier's API/webhook payloads) and `tests/`. Registering it is **one line** in
  `src/lib/couriers/registered.ts`. Guide: `docs/ADDING_A_COURIER.md`. All HTTP goes through
  `src/lib/couriers/http.ts` (timeouts, retries with exponential backoff + jitter, 429/Retry-After).
  **Never invent courier endpoints, fields or auth schemes.** Unknowns are marked
  `// TODO(courier-docs): ...` and throw `NotImplementedByAdapter`.
- **Courier credentials come from env variables**, not the database: `<COURIER>_API_TOKEN`,
  `<COURIER>_BASE_URL`, `<COURIER>_WEBHOOK_SECRET`, or for login-based APIs `<COURIER>_CLIENT_ID`,
  `<COURIER>_USERNAME`, `<COURIER>_PASSWORD` (only the ones the courier needs), in
  `.env.local` (dev) and Vercel Environment Variables (prod), listed in `.env.example`.
  A courier is **enabled only if** its required env variables are present (and `couriers.is_enabled`
  is on); otherwise `createConfiguredAdapter` throws `CourierNotConfigured`. The Couriers page
  shows Connected / Not configured / Error + last sync, and only ever shows variable *names*.
  (Changed 2026-11-27 from "AES-encrypted credentials in the DB": `couriers.credentials_encrypted`
  and `webhook_secret_encrypted` are now unused, to be dropped in a later migration;
  `CREDENTIALS_ENCRYPTION_KEY` is unused for now.)
- **Audit**: DB triggers write `audit_log` for every insert/update/delete on business tables;
  non-DB actions (login, export, credential test, API key use) call `audit()` explicitly.
- **Serverless limits**: every cron/webhook handler works in small batches against a time
  budget (stop picking new work after ~25s), is idempotent, and is safe to run twice.
- **Data**: timestamps `timestamptz` (UTC, display in user TZ); money `numeric(12,2)` + currency
  code; IDs `uuid`. Schema changes only via new migrations; never edit an applied migration.
- **Code layout**: UI in `src/app` + `src/components`; domain logic in `src/server/<domain>`
  (pure functions where possible, so they can be unit-tested); tests colocated as `*.test.ts`.
- **Design**: clean B2B UI, responsive. Brand colour is a CSS variable (default purple), brand
  name from `app_settings`. Status colours: green = delivered, blue = in transit,
  amber = delayed/on hold, red = exception/RTO/lost/damaged, grey = created/cancelled.
- **Working style**: build phase by phase. At the end of each phase run lint, typecheck,
  tests and the app, fix errors, summarise for the user, then commit
  (`feat(phase-N): <summary>`). Ask before adding any paid service or changing architecture.

## Build status (branch `feature/complete-app`, started 2026-11-30)
Phases 0–2 are done: the foundation, the courier layer, and Delhivery, Ekart and Shipway live.
The user then asked for the complete app in one go, with no more phases and no placeholder pages.

Inventory at the start:

| Area | Start state | Module |
|---|---|---|
| Dashboard (range cards, charts, recent lists, Realtime) | Partial: basic tiles | M13 |
| Shipments list (search incl. product/batch, filters, sort, columns, bulk actions) | Partial: search plus status, courier and delayed filters | M4 |
| Create/edit shipment, book via courier API (AWB + label), cancel, share link | Missing: add-by-AWB only | M4 |
| Bulk import CSV/Excel with template and error report; paste AWBs | Partial: paste/CSV, no .xlsx or template | M4 |
| Import from couriers that can list shipments | Done for Shipway; the Delhivery and Ekart APIs can't list shipments | — |
| Shipment detail (EDD vs actual, map, POD, COD, notes, activity, label) | Partial: timeline and recipient | M5 |
| Track (single and many AWBs) | Partial: single lookup | M6 |
| Public tracking `/track/[id]` | Missing | M6 |
| Exceptions engine and queue | Missing | M7 |
| Product trace and export | Missing | M8 |
| Couriers (counts, Sync now, webhook URL, errors, performance) | Partial | M9 |
| Reports, Excel/CSV/PDF export, scheduled emails | Missing | M10 |
| Notifications (templates, rules, log, providers) | Missing | M11 |
| COD & Returns | Missing | M12 |
| Settings (company, logo, SLA rules, no-scan hours, polling, time zone, demo removal) | Missing | M2 |
| Users (invite, roles, deactivate) and audit log | Missing | M2 |
| Demo seed (~300 shipments, is_demo) and "Remove demo data" | Partial: old seed, no is_demo | M3 |
| Loading, empty and error states; responsive layout; docs | Partial | M14 |

To-do (tick each module once it is committed):
- [x] **M1 Database:**
  - is_demo flags
  - tables: exceptions and their notes, cod_records, rto_records, proof_of_delivery, sla_rules, shipment_notes
  - notifications: templates, rules, outbox
  - report_schedules, sync_runs
  - new settings columns
  - Storage buckets, Realtime, RPCs, RLS
- [x] **M2 Settings, Users, audit log, branding:**
  - Settings: company profile, logo, SLA rules, thresholds, time zone, demo removal
  - Users: invite, roles, deactivate
  - audit log viewer
- [x] **M3 Demo seed:** `npm run seed:demo`, with is_demo set on every demo row
- [x] **M4 Shipments:**
  - list: search, filters, sorting, column choice, bulk actions
  - create, edit, cancel, book with the courier, label, share link
  - import from CSV/.xlsx with a template and an error report
- [x] **M5 Shipment detail:** EDD vs actual, timeline with raw status, map, POD, COD, notes, activity
- [x] **M6 Tracking:** Track page for many AWBs at once, and the public `/track/[id]` page
- [x] **M7 Exceptions:** engine (cron) and queue
- [x] **M8 Product trace:** search and export
- [x] **M9 Couriers:** page additions and courier performance
- [x] **M10 Reports:** reports, exports and schedules
- [x] **M11 Notifications:**
  - templates, rules and outbox
  - email through Resend
  - SMS and WhatsApp interfaces
- [x] **M12 COD & Returns**
- [x] **M13 Dashboard:** date ranges, charts, Realtime
- [x] **M14 Finish:** loading and error states, responsive check, docs (README, ARCHITECTURE), full test pass

Notes:
- **Booking via courier APIs:** built from the official docs and unit-tested with the doc samples. It was not run live, because a real booking creates a real pickup.
- **Done 2026-12-01:** all modules built; full pass green: `npm run check` (216 tests), `npm run build`,
  `npm run check:pages`, `npm run smoke` and `npm run e2e` (12 browser tests incl. Remove demo data) against
  the production build. Demo data was removed again after the test; reload with `npm run seed:demo`.
- **Shipway (2026-12-01):** `.env.local` now has the user's own `SHIPWAY_USERNAME` (account email) +
  `SHIPWAY_PASSWORD` (License Key; login is by OTP, the API never uses a login password). The old
  `SHIPWAY_API_TOKEN` was Shipway's public docs sample and is refused by the adapter. Vercel Production +
  Preview have the same USERNAME/PASSWORD (sensitive) since 2026-12-01; the sample token was removed. First real import: 304 orders (19 Oct to
  1 Dec), matched Shipway one-to-one; Shipway's Tracking API returns word statuses ("DELIVERED"),
  mapped in `shipway/status-map.ts`.
- **Open (needs the user):** Booking settings per courier (Couriers page) are needed before API bookings.
  `RESEND_API_KEY` / `EMAIL_FROM` for email. Merge this branch to main to make the new cron routes live
  (the pg_cron jobs already call them; until then they get 404s).
- **Company name:** set in Settings. The user's request left it as the placeholder "[Company name]".

## COD remittance (branch `feature/cod-remittance`, 2026-12-01)
- **No courier documents a remittance API**: Shipway's 38-request Postman collection, Delhivery's doc
  index (its "Invoice – Shipping Charge API" only estimates charges) and Ekart's spec.yaml were all checked.
  Remittances come from the courier's remittance report at `/cod-remittance/upload` (mapping saved in
  `couriers.settings.remittance_mapping`); optional bank statement match by UTR at `/cod-remittance/bank`.
- COD collected = delivered (trigger `shipments_cod_collected`); expected date = delivery + cycle
  (`app_settings.cod_remittance_days`, per courier `couriers.settings.remittance_days`).
- **Payer** = `aggregator_courier_id ?? courier_id`: Shipway pays the COD of parcels booked through it,
  whoever carries them. A shipment's COD links to one remittance (`cod_records.remittance_id`); a second
  remittance listing it is kept and flagged (`COD_REMITTED_TWICE`).
- Migrations: `20261201000006` is applied to production; `20261201000007_cod_payer` and
  `20261201000008_cod_cron` go out with the deploy (ask the user first).
- `npm run cron:cod` runs the reconciliation locally. No real remittance reports uploaded yet, so all
  delivered COD shows as pending.

## Send a Parcel (branch `feature/ship-and-compare-rates`, 2026-12-01)
- `/send` (single parcel), `/send/bulk` (CSV), `/settings/pickup-addresses`, `/couriers/[id]/rate-card`.
  Domain code in `src/server/shipping/` (quotes, rank, rate-card, weight, book, operations, mode, bulk).
- Live rates from all three (read-only, verified live): Shipway `getshipwaycarrierrates` (one row per carrier,
  no days), Delhivery invoice charges (Surface only, incl. GST, no COD charge, no days), Ekart
  `/data/v3/serviceability` (charges + TAT; its PIN check is `/api/v2/serviceability/{pin}` because v3 answers
  for unserviceable PINs too). Rate cards are the fallback and give days where the API gives none.
- **No test mode** (removed at the user's request, 2026-12-01): every booking, pickup, manifest and pickup-address
  registration is real. A confirmation dialog (price + courier) comes before every booking; e2e tests stop at
  that dialog and never book. Migration `20261202000002_remove_test_mode` drops `app_settings.test_mode` and
  `shipments.is_test` (applied 2026-12-01).
- Pickup addresses must be linked/registered per courier (`pickup_addresses.registrations`): Shipway
  warehouse id, Delhivery warehouse name, Ekart alias (Ekart also needs GSTIN + category of goods).
- No courier documents wallet balance, insurance or (Ekart) pickup scheduling.
- Run server modules from scripts with `NODE_OPTIONS=--conditions=react-server` (they import `server-only`).

## Analytics (branch `feature/analytics`, 2026-12-02; reworked on `feature/delivery-analytics-rework`, 2026-12-04)
- **Delivery & selling charges only** (no product cost / COGS / margin / profit since 2026-12-04; the user asked for
  this). `/analytics` = one page: 10 cards with formula tooltips, alerts, 4 charts, tables by courier / price band /
  weight slab / state / PIN, and a searchable, sortable order-level table. `/analytics/import` = courier charges
  report only. `/settings/products`, `/settings/costs` and the "sales from another system" import were removed;
  `products.cost_price/selling_price`, `other_costs`, `external_sales` stay in the DB, unused.
- **Correct data sources (branch `fix/analytics-correct-data-sources`, 2026-12-05; audit: `ANALYTICS_AUDIT.md`).**
  Every order is one channel: WEBSITE = a Shopify order (sales from Shopify only, *as ordered*: `gross_sales`,
  `discounts_ordered`, `shipping_ordered`; refunds from `shopify_refunds` on the refund date; cancelled / `is_test`
  left out) or DIRECT = a courier shipment with no Shopify order (sales = declared value). Delivery data from the
  linked courier shipments only: forward (freight, COD, other, GST) and returns (RTO + GST, reverse + GST) kept apart.
  Sales by order date, refunds by refund date, courier costs by shipment date (`costdate=order` toggle), IST.
  Net realisation = net sales − refunds − RTO value not received − forward cost − return charges − fees.
- Matching (`matching.ts`, saved in `order_links`, many shipments → one order): AWB on a Shopify fulfillment →
  order reference (`#`, Shipway's `_n`, Shopify id) → PROBABLE (phone last 10 + PIN + ±7 days + ±₹5, needs
  confirming). `manual` links are never overwritten. Duplicates: same AWB twice (counted once), order booked twice.
- `jobs.ts`: `discoverFulfillmentShipments` adds Delhivery / Ekart AWBs from Shopify fulfillments (source
  `fulfillment`, checked with the courier's tracking first; unknown AWBs skipped for 24 h). Delhivery tracking
  fills consignee / invoice / COD / order ref (fields observed live, `delhiveryConsignee`). `sync.ts`
  `analyticsSync` (discovery, estimates for shipments without charges, PIN lookups via Ekart, matching, log in
  `analytics_sync_log`) runs inside the import-shipments pg_cron (every 15 min) and from Rebuild (`/analytics/sync`).
- Pages: `/analytics` (sections Sales / Forward delivery cost / Returns / Result, channel filter, cards open the
  orders behind them via `show=`, address badge + Shopify-vs-courier view), `/analytics/data-check` (matched,
  probable, unmatched, fulfilled-no-shipment, duplicates), `/analytics/products` (phone-order description → SKU,
  `product_mappings`), `/analytics/sync`. Code: `model.ts` (pure, hand-checked in `model.test.ts`), `address.ts`,
  `load.ts` (`loadAnalytics`), `view.ts` (page + export), `tables.ts`, `filters.ts`. Migration
  `20261204000002_order_channels` (applied 2026-12-04).
- Shipway hides consignee name / phone / address (`xxxx`): address checks use PIN, city, state for those.
- Fact tables: materialised views `analytics_shipment_facts` / `analytics_item_facts` (no RLS: read only with the
  service role after a permission check), refreshed by pg_cron `refresh-analytics` (*/30) and after uploads
  (`refresh_analytics()`).
- Costs per shipment: `shipment_charges` (kind × basis ACTUAL / QUOTED / ESTIMATED × source). Best basis per kind
  wins. ACTUAL = courier charges report or per-AWB remittance deductions; QUOTED = Send a Parcel booking;
  ESTIMATED = today's courier rate API (or rate card), filled by "Estimate missing shipping costs". No courier
  documents an API for actual charges, invoices or weight discrepancy.
- Permissions: `analytics.read` (admin, management, sales), `analytics.costs` (admin, management; Sales only when
  `app_settings.sales_can_see_costs`). Cost columns are removed server-side for others. The
  `analytics_monthly` report is `restricted: "analytics"` (export route checks costs access).
- Shipway's `shipping_cost` in getorders is the fee the customer paid (stored in `customer_shipping_fee`), not our
  courier cost.
- **Carried by** (2026-12-02): parcels booked through Shipway are tracked under Shipway, but `carrier_name`
  ("Delhivery Surface (2kg)") names who carries them. `src/lib/couriers/carrier.ts` turns it into a brand
  ("Delhivery"). Shipments has a "Carried by" filter (`carrier=`), the courier filter also matches carried
  parcels, and the list shows "Delhivery (via Shipway)". The same rule drives the Couriers page counts, the
  Dashboard volume chart, and Analytics (cost per order and RTO by carrier, the `carriers` table, `carrier=`).
  "Spend by courier" stays by payer (who bills you).

## Shopify orders + rate compare (branch `feature/shopify-orders-rate-compare`, 2026-12-03)
- Shopify Admin **GraphQL 2026-10** (`src/lib/shopify/`: config, client, queries). Auth: Dev Dashboard app + **client
  credentials grant** (`SHOPIFY_CLIENT_ID`/`SECRET`, 24 h token cached per process) or a legacy `SHOPIFY_ADMIN_ACCESS_TOKEN`.
  Shopify no longer allows new admin-created custom apps. Webhook HMAC key = client secret (`SHOPIFY_WEBHOOK_SECRET` overrides).
  User guide: `SHOPIFY_SETUP.md`. Scopes incl. `read/write_merchant_managed_fulfillment_orders` (needed by `fulfillmentCreate`);
  `read_all_orders` for orders > 60 days.
- Migration `20261203000001_shopify` (applied 2026-12-03): `shopify_orders` (+ `_items`; customer data, staff-only RLS, written
  by the service role only), `box_presets`, `shopify_state` (sync cursor), `shopify_sync_log`, `shopify_webhook_deliveries`
  (dedupe by X-Shopify-Webhook-Id), `rate_quote_cache`; `shipments.source` allows `shopify`.
- Import: `/api/webhooks/shopify` (orders/create|updated|cancelled → verify HMAC → re-read the order via GraphQL → save) and the
  backup sync inside the existing `import-shipments` cron (no new pg_cron job): `updated_at >= cursor` pages, cursor saved per page.
  First import (7/30/90 days) sets the cursor back. Orders link to shipments by order number (Shipway imports) or on booking.
- `/shopify-orders` → "Ship this order" → `/send?shopify_order=<id>` pre-filled; booking links the order and pushes a
  fulfillment (AWB, carrier brand, our `/track/<token>` URL, notifyCustomer) — `src/server/shopify/fulfill.ts`.
- Send a Parcel: box presets (`/settings/boxes`), Mode/Serviceable/COD columns, per-courier outcome rows, 10-minute quote cache
  (`quote-cache.ts`, key = route + chargeable kg + boxes + payment + COD amount; failed answers aren't cached).
- Settings → Integrations → Shopify (`/settings/integrations/shopify`): status, Test connection, Sync now, Register webhooks,
  first import, sync/webhook log.
- **Live store (connected 2026-12-03):** Aminodutch, permanent domain `yktcfp-q5.myshopify.com` (env uses the alias
  `aminodutch.myshopify.com`; webhooks arrive with the permanent one, accepted via `shopify_state.shop_domain`). Dev Dashboard
  app "Order Tracking" (the other app there, `claude_test`, is unrelated). `SHOPIFY_*` in `.env.local` + Vercel Production/Preview
  (sensitive). `read_all_orders` not granted (the Scopes box rejects it), so only the last 60 days are readable. First import
  (30 days) done: 437 orders. Webhooks are NOT registered yet: production has no `/api/webhooks/shopify` until this branch is
  merged; then press Register webhooks. Vercel preview deployments are SSO-protected, so Shopify can't reach them.
