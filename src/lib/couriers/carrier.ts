/**
 * "Carried by": the courier company that physically moves a parcel. A parcel booked through an
 * aggregator (Shipway) is tracked through the aggregator, but its `carrier_name` says who carries
 * it, e.g. "Delhivery Surface (2kg)", "Amazon Surface", "Xpressbees Express". The brand is the
 * name without the service / weight suffix, so all of those group as "Delhivery", "Amazon"…
 * Shipments without a carrier name are carried by their own courier.
 */

/** Brands whose names have more than one word or an unusual spelling. */
const KNOWN: [RegExp, string][] = [
  [/^delhivery/i, "Delhivery"],
  [/^e-?kart/i, "Ekart"],
  [/^xpress\s?bees/i, "Xpressbees"],
  [/^amazon/i, "Amazon"],
  [/^blue\s?dart/i, "Blue Dart"],
  [/^dtdc/i, "DTDC"],
  [/^ecom\s?express/i, "Ecom Express"],
  [/^shadowfax/i, "Shadowfax"],
  [/^india\s?post/i, "India Post"],
  [/^shiprocket/i, "Shiprocket"],
  [/^smartr/i, "Smartr"],
  [/^dunzo/i, "Dunzo"],
  [/^borzo/i, "Borzo"],
  [/^porter/i, "Porter"],
  [/^gati/i, "Gati"],
  [/^professional\s?couriers?/i, "Professional Couriers"],
];

/** Service words after the brand ("Surface", "Express"…) and weights ("(2kg)", "0.5 KG"). */
const SUFFIX = /\s+(?:(?:surface|express|air|standard|priority|economy|reverse|heavy|lite|b2c|b2b|prepaid|cod|sdd|ndd|same\s*day|next\s*day|one\s*day)\b|\d|\().*$/i;

/** The carrier brand from a carrier name, or null when there is none. */
export function carrierBrand(carrierName: string | null | undefined): string | null {
  const name = (carrierName ?? "").trim().replace(/\s+/g, " ");
  if (!name) return null;
  for (const [re, brand] of KNOWN) if (re.test(name)) return brand;
  const stripped = name.replace(SUFFIX, "").replace(/[\s\-–:|,]+$/, "").trim() || name;
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/** Who carries a shipment: the carrier brand, else the courier it is tracked with. */
export function carriedBy(carrierName: string | null | undefined, courierName: string | null | undefined): string | null {
  return carrierBrand(carrierName) ?? (courierName?.trim() || null);
}

/**
 * The carrier as shown next to a shipment: "Delhivery (via Shipway)" when it was booked through an
 * aggregator, else just the courier.
 */
export function carrierLabel(carrierName: string | null | undefined, courierName: string | null | undefined): string {
  const carrier = carriedBy(carrierName, courierName);
  const courier = courierName?.trim() || null;
  if (!carrier) return "—";
  if (!courier || sameCarrier(carrier, courier)) return carrier;
  return `${carrier} (via ${courier})`;
}

/** Case- and space-insensitive brand comparison ("Blue Dart" = "BlueDart"). */
export function sameCarrier(a: string | null | undefined, b: string | null | undefined): boolean {
  const k = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return Boolean(a && b) && k(a) === k(b);
}

/**
 * A PostgREST `ilike` pattern matching carrier names of a brand ("Delhivery" → `Delhivery*`).
 * Only letters, digits and spaces are kept, and the value is double-quoted, so it is safe in `or()`.
 */
export function carrierNamePattern(brand: string): string | null {
  const clean = brand.replace(/[^A-Za-z0-9 ]/g, "").trim();
  if (!clean) return null;
  return `"${clean}*"`;
}
