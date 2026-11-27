-- Phase 1: extensions and enum types.

create extension if not exists pg_trgm with schema extensions;

create type public.user_role as enum ('admin', 'dispatch', 'sales', 'management');

-- The normalised status model. Keep in sync with src/couriers/types.ts (NORMALIZED_STATUSES).
create type public.shipment_status as enum (
  'CREATED',
  'PICKUP_SCHEDULED',
  'PICKED_UP',
  'IN_TRANSIT',
  'AT_HUB',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'DELIVERY_FAILED',
  'ON_HOLD',
  'DELAYED',
  'RTO_INITIATED',
  'RTO_DELIVERED',
  'LOST',
  'DAMAGED',
  'CANCELLED'
);

create type public.payment_type as enum ('PREPAID', 'COD');

create type public.event_source as enum ('WEBHOOK', 'POLL', 'MANUAL', 'IMPORT', 'SEED');
