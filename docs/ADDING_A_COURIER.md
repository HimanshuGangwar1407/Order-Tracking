# Adding a courier

Adding a courier takes a new folder, some env variables and one line of registration.
Nothing else in the app changes.

## 1. Create the folder `src/lib/couriers/<name>/`

```
src/lib/couriers/<name>/
├─ adapter.ts      the CarrierAdapter + the courier definition (defineCourier)
├─ status-map.ts   courier status codes → our 15 normalised statuses
├─ types.ts        zod schemas for the courier's API responses and webhook bodies
└─ tests/          <name>.test.ts: status map, parsing of real sample payloads, webhook signature
```

`mock/` is a complete working example.

**`adapter.ts`** exports the definition:

```ts
export const exampleCourier = defineCourier({
  key: "example",                     // = couriers.adapter_key in the database
  displayName: "Example Express",
  envPrefix: "EXAMPLE",               // → EXAMPLE_API_TOKEN, EXAMPLE_BASE_URL, ...
  env: { required: ["API_TOKEN", "BASE_URL"], optional: ["WEBHOOK_SECRET"] },
  mapping: exampleStatusMap,
  createAdapter: (config) => createExampleAdapter(config), // config.credentials.apiToken etc.
});
```

Rules:
- Use only endpoints, fields and auth schemes from the courier's official documentation.
  Anything unconfirmed gets `// TODO(courier-docs): ...` and throws `NotImplementedByAdapter`.
- Parse every response and webhook body with the zod schemas in `types.ts`.
- Keep `rawStatus`, `rawCode` and `raw` on every event. Unmapped statuses are fine: they're stored
  and reported, but they don't change the shipment's status.
- Make HTTP calls through `src/lib/couriers/http.ts` (timeouts, retries, 429 handling).

## 2. Add the env variables

| Variable | When |
|---|---|
| `<PREFIX>_API_TOKEN` | API key/token from the courier |
| `<PREFIX>_BASE_URL` | API base URL (staging or production), `https://` only |
| `<PREFIX>_WEBHOOK_SECRET` | If the courier signs webhooks |

Add them to `.env.example` (no values), `.env.local` for development, and Vercel → Project →
Settings → Environment Variables for production. Never prefix them with `NEXT_PUBLIC_`.

A courier counts as **enabled only when all its required variables are set**. Until then the
Couriers page shows it as *Not configured* and lists the missing variable names.

## 3. Register it: one line

In `src/lib/couriers/registered.ts`:

```ts
export { exampleCourier } from "./example/adapter";
```

Then point the courier's row in the database at it (`couriers.adapter_key = 'example'`), which
switches it from simulated data to the real integration.

## 4. Check

`npm run check`, then open **Couriers**: the courier should show *Connected* after the first
successful sync, or *Error* with the courier's message if the last sync failed.
