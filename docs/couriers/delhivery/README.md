# Delhivery (Express API): what the adapter is built from

Delhivery publishes no OpenAPI file. These are the official facts the adapter relies on, with
their sources (all on https://delhivery-express-api-doc.readme.io), plus what was confirmed
against the live API with a read-only call. Read on 2026-11-30.

## Base URLs and auth
- Production `https://track.delhivery.com`, staging `https://staging-express.delhivery.com`
  (`/reference/order-tracking-api`, FAQ Q.7).
- Header `Authorization: Token <token>`; one token for all APIs; it does not expire
  (FAQ, Order Creation Q.2 and Generic Q.1/Q.2; `/reference/testpin-codes`).

## Tracking (pull)
- `GET /api/v1/packages/<output>/?parameter`; "returns all the details of the scans on the
  package" (`/reference/order-tracking-api`). Rate limit: "750 requests per 5 minute per IP".
  Up to 30 AWBs per request (FAQ); the separator isn't documented, so the adapter sends one.
- **Confirmed live (2026-11-30):** `GET /api/v1/packages/json/?waybill=<awb>` is accepted. An
  unknown AWB returns HTTP 200 with
  `{"Success": false, "Error": "Data does not exists for provided Waybill(s)", "rmk": "…"}`.
- **Not documented:** the full success body (scan-history layout, EDD fields).

## Shipment / status object (from the push webhook sample)
`/reference/tracking-via-push-api-webhook-1`:
```json
{"Shipment": {"Status": {"Status": "Manifested", "StatusDateTime": "2019-01-09T17:10:42.767",
  "StatusType": "UD", "StatusLocation": "Chandigarh_Raiprkln_C (Chandigarh)",
  "Instructions": "Manifest uploaded"}, "PickUpDate": "2019-01-09T17:10:42.543",
  "NSLCode": "X-UCI", "Sortcode": "IXC/MDP", "ReferenceNo": "28", "AWB": "XXXXXXXXXXXX"}}
```
The adapter reads `Shipment.AWB` and `Shipment.Status.*` (the documented fields) wherever the
`Shipment` object appears in a tracking response, and stores the whole `Shipment` as raw payload.
Timestamps have no timezone in the docs; they are read as India time (IST, +05:30).

## Status types and statuses
- Package lifecycle (`/reference/package-lifecycle-1`): UD undelivered (forward), DL delivered
  (end status), RT returned, PP pickup pending (reverse), PU picked up (reverse), CN cancelled
  (reverse).
- Forward (`/reference/prepaid-and-cod-shipments`): UD Manifested, UD Not Picked, UD In Transit,
  UD Pending, UD Dispatched, DL Delivered; return: RT In Transit, RT Pending, RT Dispatched,
  DL RTO.
- Reverse pickups (`/reference/reverse-pickups`): PP Open, PP Scheduled, PP Dispatched,
  PU In Transit, PU Pending, PU Dispatched, DL DTO, CN Canceled, CN Closed.
- "This is a happy flow diagram, Kindly do not hardcode the flow": unknown combinations are
  stored unmapped.

## Push webhooks
Set up by Delhivery's integration team (lastmile-integration@delhivery.com), ~5–6 working
days. The client supplies the endpoint and the headers to send (e.g. an authorization header).
We ask for `Authorization: Bearer <DELHIVERY_WEBHOOK_SECRET>` on
`https://<app>/api/webhooks/delhivery`.

## Not used yet
Order creation, cancel, label and POD APIs exist in the docs but aren't wired up (the app has
no create-shipment UI yet); the adapter throws `NotImplementedByAdapter` for them.
