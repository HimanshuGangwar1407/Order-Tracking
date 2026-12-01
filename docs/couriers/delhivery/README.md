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

## Booking and cancellation (wired up; built from the docs, not yet run live)
- **Create order:** `POST /api/cmu/create.json`, body `format=json&data=<JSON>` ("This line is a
  must"), JSON `{"shipments": [...], "pickup_location": {"name": ...}}`
  (`/reference/order-creation-api`). The pickup location must equal the warehouse name registered
  with Delhivery (case-sensitive): set `pickup_location` in the Delhivery booking settings on the
  Couriers page. Seller GST TIN, HSN, return address etc. can be added there too (doc key names).
  The characters & # % ;  aren't accepted, so they are replaced with spaces.
- **Response:** only an error sample is documented (`success: false, error: true, rmk, packages: []`).
  The adapter reads `packages[0].waybill` and keeps the whole body as raw.
  TODO(courier-docs): confirm the success shape on the first real booking.
- **Cancel:** `POST /api/p/edit` `{"waybill": "...", "cancellation": "true"}`; allowed while
  Manifested / In Transit / Pending / Open / Scheduled; response `{status, waybill, remark}`
  (`/reference/cancel-order-api`).
- **Label:** the packing-slip API (`GET /api/p/packing_slip?wbns=`) returns data for designing
  your own slip, not a printable file, so the app generates the label (Code 128 AWB barcode).
- **POD:** no POD download API is used; PODs are recorded in the app.

## Send a Parcel (rates, pickup, warehouses) — added 2026-12-01
- **Rates:** `GET /api/kinko/v1/invoice/charges/.json?md=S&cgm=<grams>&o_pin&d_pin&ss=Delivered` ("Invoice -
  Shipping Charge API", "approximated values"). *Verified live:* array with `total_amount` (incl. GST),
  `charge_DL`, `charge_COD`, `charge_FS`, `tax_data`, `zone`, `charged_weight`, `divisor: 5000`. The documented
  parameters have no payment type, so COD charges aren't included; no delivery time. Only Surface (md=S) is
  quoted: the order-creation docs have no field to book Express. Limit: 40 requests/minute.
- **PIN check:** `GET /c/api/pin-codes/json/?filter_codes=<pin>` → `delivery_codes[].postal_code {pre_paid, cod,
  pickup, district, state_code, is_oda}`; an empty list = not serviceable (*verified live*).
- **Pickup:** `POST /fm/request/new/ {pickup_time hh:mm:ss, pickup_date, pickup_location, expected_package_count}`
  → 201 `{pickup_id, …}`.
- **Warehouse:** `POST /api/backend/clientwarehouse/create/` (name, registered_name, phone, email, address, city,
  pin, country, return_*). Booking refers to the warehouse by its name.
- **Manifest:** booking is the manifestation; no separate call.
- **Staging (test mode):** `https://staging-express.delhivery.com` with its own token in
  `DELHIVERY_STAGING_API_TOKEN` (optional `DELHIVERY_STAGING_BASE_URL`). Without it, test bookings are simulated.
- No wallet / balance endpoint is documented.
