# Architecture

## 1. Overview

```
                 ┌──────────────────────────── Vercel (Next.js App Router) ────────────────────────────┐
 Staff browser ─▶│ Pages: /dashboard /shipments /exceptions /trace /couriers /reports ... (RSC + client) │
   (Supabase     │ Server actions / route handlers ── session client (RLS applies)                      │
    Auth session)│                                                                                      │
 Customer ──────▶│ /t/[token]       public tracking (server-rendered, minimal fields)                   │
 Our systems ───▶│ /api/v1/*        REST API (API key) + /api/docs (OpenAPI/Swagger)                     │
 Couriers ──────▶│ /api/webhooks/[courier]   signature check → webhook_events → ingest                  │
 pg_cron/pg_net ▶│ /api/cron/*      (x-cron-secret) poll-tracking, process-jobs, scan-exceptions,        │
                 │                   send-notifications, run-reports                                     │
                 │ src/couriers/*   Carrier adapters ──HTTPS──▶ courier APIs                             │
                 └───────────────┬──────────────────────────────────────────────────────────────────────┘
                                 │ supabase-js (anon+JWT or service role)
                 ┌───────────────▼──────────────── Supabase ───────────────────────────────────────────┐
                 │ Postgres (RLS) · Auth · Storage (pod/, labels/, exports/) · Realtime · pg_cron ·     │
                 │ pg_net · Vault (cron secret, app URL)                                                │
                 └──────────────────────────────────────────────────────────────────────────────────────┘
```

### Why Supabase migrations instead of Prisma
Most of what matters in this database is Postgres-native: RLS policies, `has_role()` helper,
audit triggers, pg_cron schedules, Realtime publication, search RPCs. Prisma cannot express
these and would connect as a privileged user that bypasses RLS. So: plain SQL migrations via
the Supabase CLI, `supabase gen types` for TypeScript types, supabase-js for queries.

## 2. Folder structure

```
.
├─ CLAUDE.md
├─ .env.example
├─ docs/                     ARCHITECTURE.md, ADDING_A_COURIER.md, DEPLOYMENT.md
├─ supabase/
│  ├─ config.toml
│  └─ migrations/            0001_enums.sql, 0002_core.sql, 0003_rls.sql, 0004_audit.sql, ...
├─ scripts/
│  ├─ seed.ts                demo users (via Auth admin API), couriers, shipments, events
│  └─ cron.ts                call a cron route locally with CRON_SECRET
└─ src/
   ├─ app/
   │  ├─ (auth)/login, (auth)/accept-invite
   │  ├─ (app)/layout.tsx    sidebar shell + role guard
   │  ├─ (app)/dashboard, shipments, shipments/[id], shipments/import, track, exceptions,
   │  │        trace, couriers, couriers/health, reports, notifications, settings, users
   │  ├─ t/[token]/          public tracking page
   │  └─ api/
   │     ├─ v1/shipments/...  external REST API (API-key auth)
   │     ├─ docs/             openapi.json + Swagger UI
   │     ├─ webhooks/[courier]/route.ts
   │     └─ cron/[job]/route.ts
   ├─ components/            ui/ (buttons, tables, badges), shipments/, charts/, map/
   ├─ lib/couriers/
   │  ├─ types.ts            CarrierAdapter, CourierDefinition, NormalizedStatus, DTOs, errors
   │  ├─ registered.ts       ONE LINE PER COURIER (export { xCourier } from "./x/adapter")
   │  ├─ registry.ts         adapter_key → definition; createConfiguredAdapter (env credentials)
   │  ├─ env.ts              <COURIER>_API_TOKEN / _BASE_URL / _WEBHOOK_SECRET → configured?
   │  ├─ connection.ts       Connected / Not configured / Error for the Couriers page
   │  ├─ http.ts             fetch wrapper: timeout, retry/backoff+jitter, 429 handling
   │  ├─ mapping.ts          mapRawStatus() helper shared by all status maps
   │  ├─ mock/               adapter.ts, status-map.ts, types.ts, tests/, journey.ts …
   │  └─ delhivery/ …        adapter.ts, status-map.ts, types.ts, tests/
   ├─ server/                server-only domain logic
   │  ├─ shipments/  tracking/ (ingest, current-status derivation)  exceptions/ (rules engine)
   │  ├─ notifications/ (providers/, templates, rules)  reports/  exports/
   │  ├─ jobs/ (enqueue, claim, retry)  audit/  auth/ (requireRole, api keys)  crypto/
   └─ lib/
      ├─ supabase/           browser.ts, server.ts, admin.ts, database.types.ts
      └─ env.ts              zod-validated env vars
```

## 3. Carrier adapter contract (sketch)

```ts
export type NormalizedStatus =
  | 'CREATED' | 'PICKUP_SCHEDULED' | 'PICKED_UP' | 'IN_TRANSIT' | 'AT_HUB'
  | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'DELIVERY_FAILED' | 'ON_HOLD' | 'DELAYED'
  | 'RTO_INITIATED' | 'RTO_DELIVERED' | 'LOST' | 'DAMAGED' | 'CANCELLED';

export interface CarrierAdapter {
  readonly code: string;
  readonly capabilities: {
    createShipment: boolean; cancel: boolean; pod: boolean; label: boolean;
    rates: boolean; webhooks: boolean;
  };
  createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult>;
  getTracking(awb: string): Promise<TrackingResult>;          // events incl. raw status/payload
  cancelShipment(awb: string): Promise<void>;
  getProofOfDelivery(awb: string): Promise<ProofOfDelivery | null>;
  getLabel(awb: string): Promise<{ contentType: string; data: Uint8Array }>;
  getRates?(input: RateRequest): Promise<RateQuote[]>;
  verifyWebhook?(req: { headers: Headers; rawBody: string }): Promise<boolean>;
  parseWebhook?(rawBody: string): Promise<WebhookTrackingUpdate[]>;
  testConnection(): Promise<{ ok: boolean; message: string }>;
}
```
Each `status-map.ts` exports `{ [rawCode: string]: NormalizedStatus }` plus optional regex rules
for free-text statuses. Unknown statuses become `UNMAPPED`: stored, flagged, not applied.

**Credentials** come from env variables `<PREFIX>_API_TOKEN`, `<PREFIX>_BASE_URL`,
`<PREFIX>_WEBHOOK_SECRET` (each courier declares which it requires). A courier is enabled only when
its required variables are set and `couriers.is_enabled` is true. (Earlier plan: AES-encrypted
credentials in `couriers.credentials_encrypted`; replaced 2026-11-27, columns unused.)

## 4. Database schema

All changes are made through migrations in `supabase/migrations/`. Every business table has RLS and an audit trigger.

**Enums**: `user_role`, `shipment_status` (15 values), `payment_type`, `event_source`,
`exception_type`, `exception_status`, `exception_priority`, `cod_status`, `rto_status`,
`notification_channel`.

| Table | Key columns |
|---|---|
| `profiles` | id → auth.users, full_name, role, is_active |
| `app_settings` | single row: company profile (name, address, phone, emails, website, GSTIN), brand_color, logo_path (Storage `branding`), timezone, no_scan_hours, polling_interval_minutes, default_sla_days |
| `couriers` | code, name, adapter_key, is_enabled, settings (incl. `create_defaults` booking settings), last_sync_at / last_success_at / last_error |
| `customers`, `products` | name/company/phone/email; sku/name; `is_demo` |
| `shipments` | public_token, order/invoice, customer, ship_to_*, parcel, value, payment/COD, courier, awb (unique per courier), current status fields, edd, delivered_at, is_delayed, attempt_count, next_poll_at, label_path, cancelled_at, booked_via_api, `is_demo` |
| `shipment_items` | sku, name, batch_no, qty, product_id |
| `tracking_events` | status (NULL = unknown courier status), raw_status, raw_code, raw_payload, location, lat/lng, occurred_at, source, dedupe_hash |
| `exceptions` / `exception_notes` | type, priority, status, assignee, follow_up_at, resolution; one unresolved per shipment and type |
| `cod_records` | amount, status (PENDING/COLLECTED/REMITTED/DISPUTED), collected/remitted, remittance_ref |
| `rto_records` | reason_code, reason, status (INITIATED/IN_TRANSIT/RECEIVED/CLOSED), condition |
| `proof_of_delivery` | receiver, relation, otp_verified, signature/photo paths (Storage `pods`) |
| `shipment_notes` | internal notes |
| `sla_rules` | courier / country / state → max transit days (most specific wins) |
| `notification_templates` / `_rules` / `_outbox` | per event × channel; rules per audience (customer/team); the outbox is the send log |
| `report_schedules` | report, format, frequency, recipients, next_run_at, last_status |
| `sync_runs` | per courier: poll / import / test / manual results |
| `webhook_events` | stored courier webhooks (service role only) |
| `audit_log` | every user change (trigger) plus app actions (exports, invites, tests…) |

**SQL functions**: `dashboard_kpis`, `shipments_per_day`, `courier_performance` (optionally by state),
`region_breakdown`. These are SECURITY INVOKER, so RLS applies. `remove_demo_data()` is admin only, deletes only demo rows, and writes one audit row. `invoke_cron_route(job)` is service role only and reads Vault.

**Storage**: `branding` is public (the logo). `labels` and `pods` are private; they are served through
permission-checked routes or signed URLs. **Realtime** publishes `shipments`, `tracking_events`
and `exceptions`, and RLS applies to subscribers.

### RLS / permission matrix
| | admin | dispatch | sales | management |
|---|---|---|---|---|
| Read everything (shipments, exceptions, COD, reports, trace) | ✔ | ✔ | ✔ | ✔ |
| Create / edit / import / book / cancel shipments, POD, returns | ✔ | ✔ | – | – |
| Refresh tracking | ✔ | ✔ | ✔ | – |
| Exceptions (assign, notes, resolve), shipment notes | ✔ | ✔ | ✔ | – |
| COD reconciliation | ✔ | ✔ | – | – |
| Couriers, settings, SLA rules, notifications, report schedules, users | ✔ | – | – | – |
| Audit log | ✔ | – | – | ✔ |

The same matrix is in `src/lib/permissions.ts` (UI and server actions), and RLS enforces it in the database.

## 5. Background work (serverless, pg_cron → pg_net → protected Vercel routes)

| Job | Schedule | Route / behaviour |
|---|---|---|
| poll-tracking | every 15 min | `/api/cron/poll-tracking`: due real shipments, per-courier concurrency, ~25 s budget, backoff; interval from Settings |
| sync-shipway-orders | :07/:22/:37/:52 | imports Shipway orders with an AWB (last 30 days) |
| scan-exceptions | every 30 min | raises, refreshes and auto-resolves exceptions (`src/server/exceptions/engine.ts`) |
| send-notifications | every 5 min | sends the queued outbox through providers; not-configured channels are logged as SKIPPED; 3 retries |
| run-reports | hourly at :05 | emails due scheduled reports as attachments (Resend) |

Every route checks `x-cron-secret`, works in small batches, and is idempotent. Vault holds `app_url`
and `cron_secret`. Locally, use `npm run cron:poll` / `cron:exceptions` / `cron:notifications` /
`cron:reports` / `cron:sync-shipway`.

**Ingest pipeline** (shared by webhooks, polling, refresh and booking): map → dedupe → insert
`tracking_events` → derive state → update the shipment → queue notifications for status changes.
Demo shipments are never polled, refreshed against a courier, matched by webhooks or notified.

## 6. Other decisions
- **Exports**: `exceljs` (Excel read/write), CSV (BOM, formula-injection guard), `pdf-lib` (PDF
  tables, the 4×6 shipping label with a Code 128 barcode). One `Table` definition is rendered to all three formats.
- **Charts**: `recharts`: single-series bars, status colours with labels, hover tooltips.
- **Map**: Leaflet with OpenStreetMap tiles. OSM's tile policy suits light use; for heavy use pick a tile
  provider (it may be paid, so ask first). Scans are placed from courier coordinates or recognised city names
  (`src/lib/geo/places.ts`).
- **Public tracking**: `/track/<public_token>` (share links) or `/track/<AWB>`. It shows only status,
  ETA, courier, city-level places and support contacts, and is never indexed.
- **Notifications**: the `MessageProvider` interface. Email uses Resend (`RESEND_API_KEY`, `EMAIL_FROM`).
  SMS and WhatsApp show "Not configured" until a provider adapter is added.
- **Testing**: Vitest (unit tests, plus PGlite running the real migrations with RLS), Playwright
  click-through (`npm run e2e`), `npm run check:pages`, `npm run smoke`.
