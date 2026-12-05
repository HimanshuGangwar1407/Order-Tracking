# Analytics audit (2026-12-04)

Why the Analytics tab showed wrong numbers, checked against the live data (Supabase project
"Order Tracking", Shopify store Aminodutch, couriers Shipway / Delhivery / Ekart). Each finding:
**problem → cause → fix**. Counts are from the production database on 2026-12-04.

## Where every number came from (before this fix)

| Number | Source | Calculation |
|---|---|---|
| Total orders | `analytics_shipment_facts` (one row per **shipment**) | non-cancelled shipments dated by **shipment date** |
| Delivered / RTO | shipment status | count of shipments by status |
| Total sales | linked Shopify order's *current* subtotal, else the courier's **declared value** | RTO / lost → ₹0 |
| Total delivery cost | `shipment_charges`, best basis per kind | freight + COD + RTO + reverse + other + GST |
| Total selling charges | delivery cost + gateway/Shopify fees | prepaid only |
| Net realisation | final value − GST − selling charges | per shipment |
| Delivery ROI | (NR − TSC) ÷ TSC | |
| RTO loss | forward + RTO freight + GST | RTO shipments |

## Findings

### 1. Orders without a courier shipment in the app were not counted at all
- **Problem:** 30 Shopify orders are *fulfilled* in Shopify but have no shipment in the app, and 37 are
  unfulfilled. None of them appeared in sales.
- **Cause:** Analytics was built from shipments, not orders. The fulfilled ones were shipped outside the
  app's couriers. Their Shopify tracking numbers show 15 × Delhivery (`5980731…`, booked directly on
  Delhivery One), 6 × DTD Express, 2 × Shadowfax, 1 × BlueDart, 1 × Ekart, 1 × DTDC, 1 × Xpressbees,
  2 × Amazon, 1 with no tracking number.
- **Fix:** Website sales now come from Shopify orders, by **order date**, whether or not a courier
  shipment exists. Delhivery and Ekart AWBs found on Shopify fulfillments are added to the app
  (both APIs track by AWB; Delhivery's tracking also returns the consignee, invoice value, COD amount
  and the Shopify order number as `ReferenceNo`). AWBs from couriers that aren't connected (DTDC,
  Shadowfax, BlueDart, Amazon) are listed on the Data Check page as "fulfilled, no courier shipment".

### 2. Split / re-shipped Shipway orders were treated as separate phone orders
- **Problem:** 3 shipments (order IDs `1687_369`, `1688_538`, `1689_411`) were counted as Direct orders
  with the courier's declared value, while the Shopify orders #1687–#1689 stayed unlinked.
- **Cause:** Shipway appends `_<n>` to the order ID; matching was on the exact order number only, and a
  Shopify order could hold one shipment link (`shopify_orders.shipment_id`).
- **Fix:** Matching order: (1) AWB on a Shopify fulfillment, (2) order number with `#`, Shipway's `_<n>`
  suffix or the Shopify order ID, (3) "Probable": same phone (last 10 digits) + PIN + within 7 days +
  value within ±₹5, to be confirmed. Links live in a new `order_links` table (many shipments → one
  order); manual decisions are locked and never overwritten by a sync.

### 3. Courier-side values were used as sales
- **Problem:** For shipments without a Shopify link, sales = the courier's declared value; 4 linked pairs
  differ from Shopify's total by more than ₹5, so courier values aren't reliable for website sales.
- **Cause:** Fallback to `declared_value`.
- **Fix:** Website orders: sales only from Shopify. Courier values are used for sales **only** for
  Direct / Phone orders (no Shopify order), never added on top of a Shopify order.

### 4. Every courier charge is an estimate from today's rates
- **Problem:** All 683 charge lines are `ESTIMATED / rate_api`; 0 shipments have actual billed charges.
- **Cause:** None of Shipway, Delhivery or Ekart documents an API for billed charges / invoices (checked
  2026-12-02: Shipway's 38-request Postman collection, Delhivery's API index, Ekart's spec), and no
  charges report has been uploaded yet.
- **Fix:** Billed amounts come from the per-courier "Upload courier invoice / billing file" (matched by
  AWB; it already existed under Analytics → Import courier charges and is now linked from every
  estimated figure). Estimated rows are shown in orange and counted on the page.

### 5. RTO freight was guessed
- **Problem:** 14 of 90 RTO shipments have no RTO charge; RTO freight was assumed = forward freight.
- **Cause:** No courier reports RTO charges by API.
- **Fix:** Kept as a clearly marked estimate (orange) until the billing file gives the real figure.

### 6. Returns were mixed into forward delivery cost
- **Problem:** RTO freight and reverse-pickup freight were part of "Total delivery cost".
- **Cause:** One cost total per shipment.
- **Fix:** Forward delivery cost (freight, COD, other, GST) and return charges (RTO freight + GST, reverse
  pickup + GST) are separate everywhere; the forward freight lost on RTO orders is shown in Returns.

### 7. Refunds were taken off on the order date, and cancelled orders could count
- **Problem:** Sales used Shopify's *current* totals (refunds silently reduced the original order); 1
  cancelled Shopify order is linked to an active shipment and was counted.
- **Cause:** `current*` fields; no cancelled check on the Shopify side.
- **Fix:** Gross sales and discounts are taken as ordered; refunds come from Shopify's refunds and count
  as negative amounts on the **refund date**. Cancelled and test orders are excluded from sales (shown
  in a separate Cancelled card). Shopify's `test` flag is now read.

### 8. RTO orders' unpaid value counted as sales
- **Problem:** An RTO COD order is never paid, but its Shopify order often stays open.
- **Fix:** Its product value is shown as returned product value and taken off in Net realisation
  (unless Shopify already refunded or cancelled it, so it is never taken off twice).

### 9. Dates
- **Problem:** Sales were dated by the courier shipment date; 12 Shopify orders fall on a different day
  in UTC than in India time.
- **Fix:** Everything is bucketed in IST (Asia/Kolkata): sales by order date, refunds by refund date,
  courier costs by shipment date (toggle: by order date instead).

### 10. GST
- **Problem:** Shopify records ₹0 tax on all 334 active orders, so GST collected is ₹0.
- **Fix:** Shown as is (from Shopify) with a note; to correct it at the source, set up GST in Shopify.
  GST on courier charges: explicit GST lines, else taken out of Delhivery / Ekart rates (they include
  GST), else added at the rate in Settings — unchanged, but shown separately.

### 11. Shipments before the Shopify import couldn't match
- **Problem:** 59 shipments predate the first Shopify import (4 Nov) and showed as Direct orders.
- **Fix:** "Rebuild analytics data" re-imports Shopify orders for the chosen range (the API allows the
  last 60 days without `read_all_orders`).

### 12. Duplicates
- **Checked:** no AWB is on two shipments today, and no order number on two active shipments.
- **Fix (guard):** an AWB already in the app under any courier is never added again; duplicates (same AWB
  from two sources, or one order booked twice: shipments whose values add up to more than the order)
  are listed on the Data Check page and counted once.

### 13. Comparisons with the previous period
- **Problem:** "+375 % vs previous period" because the previous period predates the data.
- **Fix:** no comparison when the previous period starts before the first imported order.

### 14. Found while fixing
- **Shipway hides consignee name, phone and address** in its API (`xxxxxxxx`): address checks for Shipway
  shipments compare PIN, city and state; hidden fields are listed as "not reported by the courier".
  Delhivery's tracking gives name, PIN, city and state, but not phone or address line.
- **Production ran an older Shopify sync** (the earlier branches are merged to `main`), so 103 orders
  were saved without the as-ordered values while the re-read ran. The loader now falls back to Shopify's
  line items (never the order total, which includes shipping), and those orders were re-read.
- **Two orders were booked twice** (#1587, #1659: once through Shipway, once on Delhivery One): listed
  under Data check → Duplicates; sales count once, each booking's charges count.
- **A PIN directory can't confirm the town** (village / tehsil names differ under one PIN), so phone-order
  addresses are checked for PIN ↔ state, a valid mobile number and house / street details.

## Result after the fix (live data, 5 Dec 2026)
- 151 Delhivery / Ekart shipments found on Shopify fulfillments were added; 470 of 472 courier shipments
  are matched to Shopify orders (373 by AWB, 109 by order number); 2 are Direct / Phone (an Amazon order
  and order "14832").
- November, website channel, against Shopify's Admin API (orders placed 1–30 Nov, IST): 302 orders +
  96 cancelled = 398 placed; gross sales ₹4,46,751 + ₹1,80,439 cancelled = ₹6,27,190; discounts
  ₹3,235.20 + ₹1,320.20 = ₹4,555.40; shipping ₹13,181 + ₹4,606 = ₹17,787 — all equal to Shopify's figures.
  (Shopify's own Sales report shows the cancelled orders as gross sales with a reversal on the cancel
  date; the app leaves them out and shows them in the Cancelled card.)

## Limits that remain (APIs, not code)
- Delhivery One and Ekart have no API to **list** shipments: phone orders booked directly in their
  panels reach the app through Ekart's webhook (all Ekart shipments), Shopify fulfillments (AWB), or the
  courier report upload (Shipments → Import). Shipway lists every order (45-day re-sweep).
- No courier offers billed charges by API: the billing-file upload is the only source of actual charges.
- Comparing with Shopify's own Analytics reports needs the `read_reports` scope (or the Shopify
  connector signed in); the reconciliation here uses Shopify's definitions on Admin API data.
