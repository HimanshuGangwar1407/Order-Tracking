-- Shipments can be added from just courier + tracking ID (AWB): the delivery address becomes
-- optional (filled from the upload, by hand, or from the courier's tracking data when it has it).
-- Country stays required (the app sends 'IN' when none is given).
alter table public.shipments alter column ship_to_name drop not null;
alter table public.shipments alter column ship_to_address1 drop not null;
alter table public.shipments alter column ship_to_city drop not null;
alter table public.shipments alter column ship_to_postal_code drop not null;
