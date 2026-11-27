/** A small simulated logistics network for the mock courier: cities, hubs and coordinates. */

export interface Place {
  name: string;
  country: string;
  lat: number;
  lng: number;
}

export const ORIGIN: Place = { name: "Mumbai Warehouse", country: "IN", lat: 19.076, lng: 72.8777 };

const p = (name: string, country: string, lat: number, lng: number): Place => ({ name, country, lat, lng });

export const CITIES: Record<string, Place> = {
  Mumbai: p("Mumbai", "IN", 19.076, 72.8777),
  Delhi: p("Delhi", "IN", 28.6139, 77.209),
  Bengaluru: p("Bengaluru", "IN", 12.9716, 77.5946),
  Chennai: p("Chennai", "IN", 13.0827, 80.2707),
  Kolkata: p("Kolkata", "IN", 22.5726, 88.3639),
  Hyderabad: p("Hyderabad", "IN", 17.385, 78.4867),
  Pune: p("Pune", "IN", 18.5204, 73.8567),
  Ahmedabad: p("Ahmedabad", "IN", 23.0225, 72.5714),
  Jaipur: p("Jaipur", "IN", 26.9124, 75.7873),
  Lucknow: p("Lucknow", "IN", 26.8467, 80.9462),
  Amsterdam: p("Amsterdam", "NL", 52.3676, 4.9041),
  Rotterdam: p("Rotterdam", "NL", 51.9244, 4.4777),
  Berlin: p("Berlin", "DE", 52.52, 13.405),
  Frankfurt: p("Frankfurt", "DE", 50.1109, 8.6821),
  London: p("London", "GB", 51.5072, -0.1276),
  Manchester: p("Manchester", "GB", 53.4808, -2.2426),
  Dubai: p("Dubai", "AE", 25.2048, 55.2708),
  "Abu Dhabi": p("Abu Dhabi", "AE", 24.4539, 54.3773),
  "New York": p("New York", "US", 40.7128, -74.006),
  Chicago: p("Chicago", "US", 41.8781, -87.6298),
  Singapore: p("Singapore", "SG", 1.3521, 103.8198),
};

/** Domestic sort hubs (India). */
export const DOMESTIC_HUBS: Place[] = [
  p("Bhiwandi Sort Hub", "IN", 19.2813, 73.0483),
  p("Nagpur Transit Hub", "IN", 21.1458, 79.0882),
  p("Delhi Gateway Hub", "IN", 28.5562, 77.1),
  p("Bengaluru Sort Centre", "IN", 13.1986, 77.7066),
];

export const EXPORT_GATEWAY: Place = p("Mumbai Air Gateway", "IN", 19.0896, 72.8656);

/** Arrival gateway per destination country. */
export const IMPORT_GATEWAYS: Record<string, Place> = {
  NL: p("Amsterdam Schiphol Gateway", "NL", 52.3105, 4.7683),
  DE: p("Leipzig Air Hub", "DE", 51.4239, 12.2364),
  GB: p("East Midlands Gateway", "GB", 52.8311, -1.3281),
  AE: p("Dubai Logistics Hub", "AE", 24.8964, 55.161),
  US: p("Cincinnati Air Hub", "US", 39.0489, -84.6678),
  SG: p("Singapore Changi Hub", "SG", 1.3644, 103.9915),
};

/** Resolve a destination city to a known place, falling back to a pseudo-location. */
export function resolvePlace(city: string, country: string): Place {
  const known = CITIES[city];
  if (known) return known;
  const gateway = IMPORT_GATEWAYS[country];
  if (gateway) return { ...gateway, name: city };
  return { name: city, country, lat: ORIGIN.lat, lng: ORIGIN.lng };
}
