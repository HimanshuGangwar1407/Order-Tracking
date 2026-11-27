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

## 4. Database schema (Phase 1 creates the core; later phases add the rest)

**Enums**: `user_role`, `shipment_status` (15 values), `payment_type` (PREPAID, COD),
`event_source` (WEBHOOK, POLL, MANUAL, IMPORT), `exception_type`, `exception_status`,
`job_status`, `notification_channel`, `cod_status`.

| Table | Key columns |
|---|---|
| `profiles` | id → auth.users, full_name, role, is_active |
| `app_settings` | single row: company_name, brand_color, logo_path, timezone, default SLA |
| `couriers` | code (unique), name, is_enabled, capabilities jsonb, credentials_encrypted, webhook_secret_encrypted, settings jsonb, last_sync_at, last_success_at, last_error, last_error_at |
| `customers` | name, phone, email, company |
| `products` | sku (unique), name |
| `shipments` | public_token, order_no, invoice_no, customer_id, ship_to_* (name, phone, email, address1/2, city, state, postal_code, country), weight_kg, length/width/height_cm, declared_value, currency, payment_type, cod_amount, courier_id, awb (unique per courier), current_status, current_status_at, last_location, last_event_at, dispatched_at, edd, delivered_at, is_delayed, attempt_count, next_poll_at, poll_error_count, created_by |
| `shipment_items` | shipment_id, product_id, sku, name, batch_no, qty |
| `tracking_events` | shipment_id, status (nullable if unmapped), raw_status, raw_code, description, location, lat, lng, occurred_at, source, raw_payload jsonb, dedupe_hash (unique) |
| `proof_of_delivery` | shipment_id, receiver_name, relation, signature_path, photo_path, otp_verified, delivered_at, raw |
| `exceptions` | shipment_id, type, severity, status, assignee_id, follow_up_at, resolution, opened_at, resolved_at (one open row per shipment+type) |
| `exception_notes` | exception_id, author_id, body |
| `cod_records` | shipment_id, amount, status (PENDING/COLLECTED/REMITTED/DISPUTED), collected_at, remitted_at, remittance_ref, reconciled_at |
| `rto_records` | shipment_id, reason, initiated_at, returned_at, condition, notes |
| `sla_rules` | courier_id?, country?, region?, max_transit_days, no_scan_hours, priority |
| `webhook_events` | courier_id, received_at, signature_valid, headers, payload, dedupe_key (unique), processed_at, error |
| `sync_runs` | courier_id, kind (POLL/WEBHOOK/TEST), started_at, finished_at, ok, processed, failed, error |
| `jobs` | type, payload, status, attempts, max_attempts, next_run_at, locked_at, last_error (claimed with `FOR UPDATE SKIP LOCKED` via RPC) |
| `notification_templates` | channel, key, subject, body, locale, is_active |
| `notification_rules` | trigger (status or exception type), channel, template_id, recipient (customer/internal), is_enabled |
| `notification_outbox` | shipment_id, channel, to, subject, body, status, provider_message_id, attempts, error, sent_at |
| `report_schedules` | report_type, format, recipients, frequency, next_run_at, last_run_at |
| `exports` | type, format, storage_path, created_by, expires_at |
| `api_keys` | name, prefix, key_hash, scopes, created_by, last_used_at, revoked_at |
| `audit_log` | actor_id, actor_type (user/api_key/system/courier), action, entity, entity_id, before, after, ip, created_at |

**Search**: `pg_trgm` GIN indexes on awb, order_no, invoice_no, customer name/phone,
item sku/batch_no; a `search_shipments(q, filters…)` RPC.
**Dashboards**: SQL views/RPCs (`kpi_summary`, `courier_performance`, `region_breakdown`,
`sla_breaches`).

### RLS / permission matrix
| | admin | dispatch | sales | management |
|---|---|---|---|---|
| Shipments read | ✔ | ✔ | ✔ | ✔ |
| Shipments create/edit/import/cancel | ✔ | ✔ | – | – |
| Exceptions: notes/assign/resolve | ✔ | ✔ | ✔ | – |
| COD reconcile | ✔ | ✔ | – | – |
| Couriers & credentials, settings, users, API keys | ✔ | – | – | – |
| Reports/exports | ✔ | ✔ | ✔ | ✔ |
| Audit log read | ✔ | – | – | ✔ |

`couriers.credentials_encrypted`, `api_keys.key_hash`, `webhook_events` and `jobs` are not
selectable by any `authenticated` role, only by the service role. Public tracking uses a
server-side query that returns only: status, timeline (date, location, normalised description),
EDD, courier name and masked destination city.

## 5. Background work (serverless)

| Job | Trigger | Behaviour |
|---|---|---|
| poll-tracking | pg_cron every 15 min → pg_net POST `/api/cron/poll-tracking` | Picks ≤ N non-terminal shipments with `next_poll_at <= now()` (oldest first), per-courier concurrency cap, stops after ~25s; sets next_poll_at with backoff (sooner when OUT_FOR_DELIVERY, slower when stale) |
| process-jobs | every 5 min | Claims due `jobs` rows (webhook reprocessing, POD/label fetch, notifications) with exponential backoff on failure; dead-letters after max_attempts |
| scan-exceptions | every 30 min | SLA breach, no scan for X hours, failed attempts, RTO, lost/damaged → upsert `exceptions` |
| send-notifications | every 5 min | Sends queued `notification_outbox` rows via provider interface |
| run-reports | hourly | Generates due scheduled reports → Storage → emails link |

Cron secret and app URL are stored in **Supabase Vault**; the pg_cron job reads them, so they
never appear in SQL migrations. Webhooks: verify signature → insert `webhook_events`
(idempotent) → ingest immediately; on failure enqueue a `jobs` retry and still return 2xx.

**Ingest pipeline** (shared by webhook, poll, mock, manual): normalise → dedupe by hash →
insert `tracking_events` → recompute current status (latest by `occurred_at`; terminal statuses
are sticky unless followed by an RTO event) → update shipment → enqueue notifications/exception
checks. Realtime publishes `shipments` and `tracking_events` changes, and RLS applies to them.

## 6. Other decisions
- **Excel**: `exceljs` (import + export). CSV: `papaparse`. PDF: `@react-pdf/renderer`.
- **Map**: Leaflet + OpenStreetMap tiles for development. OSM's tile policy doesn't suit heavy
  production use, so pick a tile provider before go-live (may be paid, so ask first).
- **OpenAPI**: generated from zod schemas (`@asteasolutions/zod-to-openapi`), Swagger UI at `/api/docs`.
- **Public page abuse**: unguessable `public_token` URLs; AWB lookup also needs the order no.
  or the last 4 digits of the phone number; simple Postgres-backed rate limit.
- **Notifications**: `EmailProvider`, `SmsProvider`, `WhatsAppProvider` interfaces; default
  dev provider writes to the outbox/log only. Real providers are added when the user picks them.
