# Shipway integration notes

Shipway is a shipping **aggregator**: one account books and tracks parcels on many carriers
(Delhivery, Ekart, Xpressbees, Shadowfax, …). In this app, Shipway is one courier
(`adapter_key = 'shipway'`). Shipments booked through Shipway are tracked through Shipway,
whichever carrier physically carries them. The carrier's name is shown in the status event
description ("via Shipway Delhivery (0.5kg)").

**Source:** the official API docs, a published Postman collection:
https://apidocs.shipway.com (collection `TW74hQ7r`, owner 14217096). Everything below comes from
it, apart from the points marked *verified live*.

## Credentials

| Variable | Value |
|---|---|
| `SHIPWAY_API_TOKEN` | `base64("<Shipway email>:<License Key>")`, sent as `Authorization: Basic <token>`. The License Key is under Shipway → Profile → Manage profile. Generating a new key invalidates the old one. |
| `SHIPWAY_BASE_URL` | `https://app.shipway.com` (all endpoints are under `/api/…`) |
| `SHIPWAY_WEBHOOK_SECRET` | Optional. A random secret of our own, used in the callback URL (see Webhooks) |

*Verified live (2026-11-30):*
- A valid token returns 200.
- Wrong credentials return `401 {"message":"Unauthorized","status":401}`.

## Endpoints used

| Use | Endpoint |
|---|---|
| Tracking (polling) | `GET /api/tracking?awb_numbers=<awb>&tracking_history=1` (up to 100 comma-separated AWBs; we send one) |
| Test connection | `GET /api/pincodeserviceable?pincode=110001` (read-only). `message` is either a list of carriers or the sentence "No Carrier found for pincode serviceability" |

### Tracking response

The response is an array with one entry per AWB:
- `{awb, tracking_details: {shipment_status, reason_code?, description?, shipment_details[], track_url, shipment_track_activities[]}}`
- or, for an unknown AWB, `{awb, error: "AWB not found"}` with HTTP 200 (*verified live*). This is reported as a non-retryable not-found error.
- `awb` can be a number or a string.

**History:** the docs' examples use `shipment_track_activities[] {date, activity, location}`, while the field description says `tracking_history[] {status, location, timestamp, remarks}`. Both layouts are accepted.

The history lines are the carriers' free text and carry no code. They go on the timeline but are **unmapped**, so only the coded `shipment_status` changes a shipment's status.

**The status event:**
- It carries `rawCode = shipment_status` and is dated by the newest scan.
- If there is no scan history, it is dated by `delivered_date` (when the status is DEL) or `pickup_date`.
- If Shipway gives no date at all, the event is left out rather than dated "now", so repeated polls stay deduplicated.

**Times** have no timezone ("2025-11-13 07:48:01") and are read as IST.

## Status codes

- **Source:** the `getorders` "Shipment Status Description" table, plus `PKF` and `OFD`, which appear only in the Tracking API description.
- **Mapping:** see `src/lib/couriers/shipway/status-map.ts`.
- **Codes that don't change a shipment's status:** `NFI` (Status Pending), `NFIDS` and `ROTH` (Others) say nothing about where the parcel is. They are stored and flagged, but never move the shipment's status.
- **Exception reasons:** the NDR/NPR codes (`SHNDR*`, `SHPFR*`, `RTONDR*`, `SHRNPR*`, `QCRNPR*`, `RVPNDR*`) are exception *reasons*, not statuses. When the Tracking API returns `reason_code`/`description`, they go in the event description.

## Webhooks

**Callback format:** "Callback Response format (Webhooks)". It is a single JSON object containing:
- `awbno`
- `current_status`, a code such as `DEL`
- `status_time`
- `scans_current_status`
- `api_input.scans`, an object keyed "0", "1", … with `{location, time, status}`

**Registering the URL:** done in the Shipway panel, under Track → Tracking Webhooks → Add the URL.

**Verification:** Shipway documents **no signature or secret header**. The callback URL is ours, so the secret goes in it:

```
https://ordertracking-phi.vercel.app/api/webhooks/shipway?token=<SHIPWAY_WEBHOOK_SECRET>
```

**How requests are handled:**
- Requests without the right token get a 401.
- All requests are stored in `webhook_events`; the URL and its token are not stored.

**Caveat:** the token travels in the URL, so it can show up in hosting request logs. If it leaks, change `SHIPWAY_WEBHOOK_SECRET` in `.env.local` and Vercel, then update the URL in Shipway.

## Order import (Shipway → app)

Shipments booked in Shipway are imported automatically, so nobody types them in:
- **Code:** `src/server/imports/shipway-orders.ts`.
- **Schedule:** pg_cron job `sync-shipway-orders` (migration `20261130000004`) runs at :07, :22, :37 and :52. It calls `/api/cron/sync-shipway-orders`. Locally, use `npm run cron:sync-shipway`.

**How it reads orders:**
- It calls `GET /api/getorders?date_from=<30 days ago>&date_to=<tomorrow>&page=N`, 100 orders per page.
- *Verified live:* without dates, Shipway only returns a recent window, so dates are always sent.
- An empty result is `{"success":1,"message":"No order found"}`.

**Which orders become shipments:**
- Only orders that have a `tracking_number` (AWB) are imported, as shipments on the Shipway courier.
- Orders without an AWB, or without a usable delivery address, are skipped and counted.
- Existing shipments (same courier + AWB) are left alone.

**Field mapping:**
- `order_id` → order no.
- `invoice_number` → invoice no.
- Shipping address, falling back to the billing address.
- `weight` (grams) → kg, and `box_*` sizes in cm.
- `order_total` → declared value.
- A `payment_method` containing "COD" → COD, with the order total as the amount to collect.

**Items:** imported only when `product_quantity` is present, since that is the documented quantity field. `getorders` examples show `amount` instead, which isn't documented, so it isn't used.

**After import:** new shipments are queued for the next tracking poll (`next_poll_at = now`).

## Booking and cancellation (wired up; built from the docs, not yet run live)
- **Book:** `POST /api/v2orders` ("Push order with label generation"). Requires `warehouse_id` and
  `return_warehouse_id` (Shipway → Warehouses, or `GET /api/getwarehouses`) in the Shipway booking
  settings on the Couriers page; optional `carrier_id` (else Shipway's recommended carrier).
  Documented 201 response: `awb_response.AWB` and `awb_response.shipping_url` (label PDF), which
  the app downloads into Storage. Errors come back as `{"success": false, "message": ...}`.
- **Cancel:** `POST /api/Cancel/` `{"awb_number": [...]}`. Per the docs, carrier-side cancellation
  only happens for some carriers; for others it's cancelled on Shipway's side only.
- Not used: NDR actions, returns, rates (documented).
- **Rate limit:** none documented; polling uses concurrency 2.

## Send a Parcel (rates, warehouses, pickup, manifest) — added 2026-12-01
| Use | Endpoint (Postman collection) | Notes |
|---|---|---|
| Rates | `GET /api/getshipwaycarrierrates?fromPincode&toPincode&paymentType=prepaid\|cod&weight&length&breadth&height&cummulativePrice` | *Verified live (read-only)*: `rate_card[] {carrier_id, courier_name, delivery_charge, rto_charge, cod_charges (COD only), charged_weight, zone}`. No delivery time, GST not stated. One quote per carrier on the account; `carrier_id` is passed to booking. |
| PIN check | `GET /api/pincodeserviceable?pincode&payment_type=P\|C` | list of carriers, or the sentence "No Carrier found…" |
| Warehouses | `GET /api/getwarehouses` (link existing), `POST /api/warehouse/` (create) | booking uses the warehouse id |
| Pickup | `POST /api/createpickup/` | the docs table says pickup_date yyyy-dd-mm but the example is yyyy-mm-dd: the example is followed. Only error samples are documented. |
| Manifest | `POST /api/Createmanifest/ {"order_ids": [...]}` | returns `"manifest ids"` |
No wallet / balance endpoint and no sandbox are documented: in test mode bookings, pickups and manifests are simulated.
