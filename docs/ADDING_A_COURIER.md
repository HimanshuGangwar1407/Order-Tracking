# Adding a courier

Adding a courier takes a new folder, some env variables and one line of registration.
Nothing else in the app changes: polling, webhooks, the Couriers page and "Test connection"
pick it up automatically.

## 0. Get the official API docs

Save them in `docs/couriers/<name>/` (e.g. the OpenAPI `spec.yaml`). The adapter is written
from these only.

## 1. Create the folder `src/lib/couriers/<name>/`

```
src/lib/couriers/<name>/
├─ adapter.ts      the CarrierAdapter + the courier definition (defineCourier)
├─ status-map.ts   courier statuses → our 15 normalised statuses
├─ types.ts        zod schemas for the courier's API responses, requests and webhook bodies
├─ auth.ts         (only if the courier needs a login call; see "Login-based auth" below)
└─ tests/          <name>.test.ts: status map, parsing of sample payloads from the docs,
                   auth, create/cancel/label, webhooks. Fake fetch only, no real API calls.
```

`ekart/` is the reference for a real courier; `mock/` is the simulated one.

**`adapter.ts`** exports the definition:

```ts
export const exampleCourier = defineCourier({
  key: "example",                     // = couriers.adapter_key in the database
  displayName: "Example Express",
  envPrefix: "EXAMPLE",               // → EXAMPLE_API_TOKEN, EXAMPLE_BASE_URL, ...
  env: { required: ["API_TOKEN", "BASE_URL"], optional: ["WEBHOOK_SECRET"] },
  polling: { concurrency: 2 },        // max parallel tracking calls per poll run
  mapping: exampleStatusMap,
  createAdapter: (config) => createExampleAdapter(config), // config.credentials.apiToken etc.
});
```

Rules:
- Use only endpoints, fields and auth schemes from the courier's official documentation.
  Anything unconfirmed gets `// TODO(courier-docs): ...` and throws `NotImplementedByAdapter`
  (set the matching `capabilities` flag to `false`).
- Parse every response and webhook body with the zod schemas in `types.ts`. Use loose objects
  and plain-string status fields so new fields/statuses don't break parsing.
- Keep `rawStatus`, `rawCode` and `raw` on every event. Unmapped statuses are fine: they're stored
  and reported, but they don't change the shipment's status. Map **every** status the docs list
  (the Ekart tests read the list straight from the spec to enforce this).
- Make HTTP calls through `src/lib/couriers/http.ts` (`courierFetch` + `readJson`): per-attempt
  timeout, retries with backoff + jitter on network errors/5xx/429 (honours Retry-After).
  GETs retry by default; **never** enable retries on create-shipment (it would create duplicates).
- Never log or return credentials or tokens in error messages.
- `testConnection()` must be read-only (e.g. log in + a serviceability lookup).
- Set `polling.concurrency` from the documented rate limit; use 1–2 when none is documented.
- `verifyWebhook()` must check the courier's documented signature/secret. If the docs don't say
  exactly how, return `false` (requests are still stored in `webhook_events` for inspection).
  If the courier documents **no** signing at all but lets you enter the callback URL yourself,
  put the secret in that URL (`/api/webhooks/<code>?token=<WEBHOOK_SECRET>`) and compare
  `request.url`'s `token` in constant time (see `shipway/adapter.ts`). The URL isn't stored.
- Local times without a timezone (common with Indian couriers): use `parseIndiaTime` from
  `src/lib/couriers/time.ts` (reads them as IST, returns ISO UTC).
- Events must be **stable across polls** (same time, code, text and location for the same scan),
  because events are deduplicated on those fields. Never date an event with "now".

### Login-based auth (token that expires)
If the courier exchanges credentials for a temporary token (Ekart does), put that in `auth.ts`:
cache the token per server instance, renew it a few minutes before `expires_in` runs out, share
one in-flight login between concurrent calls, and on a 401 drop the token and retry once. See
`ekart/auth.ts`.

### Courier-specific create-shipment fields
`CreateShipmentInput` holds what all couriers share. Fields with no shared meaning (GST amounts,
seller details, invoice date…) come from `couriers.settings.create_defaults` (fixed per account)
and `input.courierOptions` (per shipment). Merge them in the adapter and validate the final
payload with the courier's zod request schema, so a missing field is named before any API call.

## 2. Add the env variables

| Variable | When |
|---|---|
| `<PREFIX>_API_TOKEN` | The courier uses a fixed API key/token |
| `<PREFIX>_CLIENT_ID`, `<PREFIX>_USERNAME`, `<PREFIX>_PASSWORD` | The courier logs in for a temporary token |
| `<PREFIX>_BASE_URL` | API base URL (staging or production), `https://` only |
| `<PREFIX>_WEBHOOK_SECRET` | If the courier signs webhooks |

Need another kind of credential? Add the key to `COURIER_ENV_KEYS` / `CourierCredentials` in
`types.ts` and to the map in `env.ts`.

Add them to `.env.example` (no values), `.env.local` for development, and Vercel → Project →
Settings → Environment Variables for production. Never prefix them with `NEXT_PUBLIC_`.

A courier counts as **enabled only when all its required variables are set**. Until then the
Couriers page shows it as *Not configured*, lists the missing variable names, and polling skips it.

## 3. Register it: one line

In `src/lib/couriers/registered.ts`:

```ts
export { exampleCourier } from "./example/adapter";
```

Then make sure a `couriers` row points at it (`adapter_key = 'example'`): either insert one in a
migration (as `20261130000001_…` does for Ekart) or switch an existing simulated row from
`adapter_key = 'mock'` to the new key.

## 4. Webhooks and polling

- Webhook URL to give the courier: `https://<app-domain>/api/webhooks/<courier code>`.
  Every request is stored in `webhook_events`; only verified ones are applied.
- Polling needs nothing extra: pg_cron calls `/api/cron/poll-tracking` every 15 minutes and it
  polls due shipments of every configured courier (locally: `npm run cron:poll`).

## 5. Check

`npm run check`, `npm run build`, then with `npm run dev` running: `npm run smoke`, and open
**Couriers** and click **Test connection**. The courier shows *Connected* after a successful
test or sync, or *Error* with the courier's message.
