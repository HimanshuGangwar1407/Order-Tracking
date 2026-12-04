-- Delivery & selling-charge analytics (replaces product-cost / profit analytics in the app).
--
-- Additive only. products.cost_price / selling_price, other_costs and external_sales.cost are no
-- longer read or shown by the app (kept so the change can be reversed; to be dropped later).

-- ---------------------------------------------------------------- selling-charge settings
alter table public.app_settings
  -- Payment gateway (prepaid orders): % of the order value + a fixed fee per order, GST on top.
  add column gateway_fee_percent          numeric(5,2)  not null default 0 check (gateway_fee_percent between 0 and 100),
  add column gateway_fixed_fee            numeric(12,2) not null default 0 check (gateway_fixed_fee >= 0),
  -- Shopify transaction fee (orders paid through a third-party gateway), GST on top.
  add column shopify_fee_percent          numeric(5,2)  not null default 0 check (shopify_fee_percent between 0 and 100),
  -- GST on courier charges and on gateway / Shopify fees.
  add column charges_gst_percent          numeric(5,2)  not null default 18 check (charges_gst_percent between 0 and 100),
  -- Orders whose delivery cost is above this % of the selling price are listed as alerts.
  add column delivery_cost_alert_percent  numeric(5,2)  not null default 15 check (delivery_cost_alert_percent between 0 and 1000);

-- ---------------------------------------------------------------- Shopify selling side
-- Current values (after refunds, returns and edits), from the Admin API; filled by the sync.
alter table public.shopify_orders
  add column discount          numeric(12,2),
  add column shipping_charged  numeric(12,2),
  add column tax_total         numeric(12,2),
  add column taxes_included    boolean,
  -- What the customer was charged when ordering (gateway fees are on this).
  add column original_total    numeric(12,2);
