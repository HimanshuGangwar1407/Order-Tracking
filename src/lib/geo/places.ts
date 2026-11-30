/**
 * Known places with coordinates. Used to (1) put tracking scans on the route map when the courier
 * sends a location name but no coordinates, and (2) generate demo data.
 */
export interface Place {
  city: string;
  state: string | null;
  postal: string;
  country: string;
  lat: number;
  lng: number;
  /** Other spellings / hub names that couriers use for this city. */
  aliases?: string[];
}

export const INDIAN_PLACES: Place[] = [
  { city: "Mumbai", state: "Maharashtra", postal: "400001", country: "IN", lat: 19.076, lng: 72.8777, aliases: ["bombay", "bhiwandi"] },
  { city: "Delhi", state: "Delhi", postal: "110001", country: "IN", lat: 28.6139, lng: 77.209, aliases: ["new delhi", "del_"] },
  { city: "Gurugram", state: "Haryana", postal: "122001", country: "IN", lat: 28.4595, lng: 77.0266, aliases: ["gurgaon", "ggn"] },
  { city: "Noida", state: "Uttar Pradesh", postal: "201301", country: "IN", lat: 28.5355, lng: 77.391 },
  { city: "Bengaluru", state: "Karnataka", postal: "560001", country: "IN", lat: 12.9716, lng: 77.5946, aliases: ["bangalore", "blr"] },
  { city: "Chennai", state: "Tamil Nadu", postal: "600001", country: "IN", lat: 13.0827, lng: 80.2707, aliases: ["madras", "maa"] },
  { city: "Kolkata", state: "West Bengal", postal: "700001", country: "IN", lat: 22.5726, lng: 88.3639, aliases: ["calcutta", "ccu"] },
  { city: "Hyderabad", state: "Telangana", postal: "500001", country: "IN", lat: 17.385, lng: 78.4867, aliases: ["hyd"] },
  { city: "Pune", state: "Maharashtra", postal: "411001", country: "IN", lat: 18.5204, lng: 73.8567 },
  { city: "Ahmedabad", state: "Gujarat", postal: "380001", country: "IN", lat: 23.0225, lng: 72.5714, aliases: ["amd"] },
  { city: "Surat", state: "Gujarat", postal: "395003", country: "IN", lat: 21.1702, lng: 72.8311 },
  { city: "Jaipur", state: "Rajasthan", postal: "302001", country: "IN", lat: 26.9124, lng: 75.7873 },
  { city: "Lucknow", state: "Uttar Pradesh", postal: "226001", country: "IN", lat: 26.8467, lng: 80.9462 },
  { city: "Kanpur", state: "Uttar Pradesh", postal: "208001", country: "IN", lat: 26.4499, lng: 80.3319 },
  { city: "Nagpur", state: "Maharashtra", postal: "440001", country: "IN", lat: 21.1458, lng: 79.0882 },
  { city: "Indore", state: "Madhya Pradesh", postal: "452001", country: "IN", lat: 22.7196, lng: 75.8577 },
  { city: "Bhopal", state: "Madhya Pradesh", postal: "462001", country: "IN", lat: 23.2599, lng: 77.4126 },
  { city: "Patna", state: "Bihar", postal: "800001", country: "IN", lat: 25.5941, lng: 85.1376 },
  { city: "Chandigarh", state: "Chandigarh", postal: "160017", country: "IN", lat: 30.7333, lng: 76.7794 },
  { city: "Ludhiana", state: "Punjab", postal: "141001", country: "IN", lat: 30.901, lng: 75.8573 },
  { city: "Amritsar", state: "Punjab", postal: "143001", country: "IN", lat: 31.634, lng: 74.8723 },
  { city: "Dehradun", state: "Uttarakhand", postal: "248001", country: "IN", lat: 30.3165, lng: 78.0322 },
  { city: "Kochi", state: "Kerala", postal: "682011", country: "IN", lat: 9.9312, lng: 76.2673, aliases: ["cochin", "ernakulam"] },
  { city: "Thiruvananthapuram", state: "Kerala", postal: "695001", country: "IN", lat: 8.5241, lng: 76.9366, aliases: ["trivandrum"] },
  { city: "Coimbatore", state: "Tamil Nadu", postal: "641001", country: "IN", lat: 11.0168, lng: 76.9558 },
  { city: "Madurai", state: "Tamil Nadu", postal: "625001", country: "IN", lat: 9.9252, lng: 78.1198 },
  { city: "Visakhapatnam", state: "Andhra Pradesh", postal: "530001", country: "IN", lat: 17.6868, lng: 83.2185, aliases: ["vizag"] },
  { city: "Vijayawada", state: "Andhra Pradesh", postal: "520001", country: "IN", lat: 16.5062, lng: 80.648 },
  { city: "Bhubaneswar", state: "Odisha", postal: "751001", country: "IN", lat: 20.2961, lng: 85.8245 },
  { city: "Guwahati", state: "Assam", postal: "781001", country: "IN", lat: 26.1445, lng: 91.7362 },
  { city: "Raipur", state: "Chhattisgarh", postal: "492001", country: "IN", lat: 21.2514, lng: 81.6296 },
  { city: "Ranchi", state: "Jharkhand", postal: "834001", country: "IN", lat: 23.3441, lng: 85.3096 },
  { city: "Vadodara", state: "Gujarat", postal: "390001", country: "IN", lat: 22.3072, lng: 73.1812, aliases: ["baroda"] },
  { city: "Nashik", state: "Maharashtra", postal: "422001", country: "IN", lat: 19.9975, lng: 73.7898 },
  { city: "Mysuru", state: "Karnataka", postal: "570001", country: "IN", lat: 12.2958, lng: 76.6394, aliases: ["mysore"] },
  { city: "Mangaluru", state: "Karnataka", postal: "575001", country: "IN", lat: 12.9141, lng: 74.856, aliases: ["mangalore"] },
  { city: "Panaji", state: "Goa", postal: "403001", country: "IN", lat: 15.4909, lng: 73.8278, aliases: ["goa"] },
  { city: "Jammu", state: "Jammu and Kashmir", postal: "180001", country: "IN", lat: 32.7266, lng: 74.857 },
  { city: "Shimla", state: "Himachal Pradesh", postal: "171001", country: "IN", lat: 31.1048, lng: 77.1734 },
  { city: "Varanasi", state: "Uttar Pradesh", postal: "221001", country: "IN", lat: 25.3176, lng: 82.9739 },
];

export const INTERNATIONAL_PLACES: Place[] = [
  { city: "Dubai", state: null, postal: "00000", country: "AE", lat: 25.2048, lng: 55.2708 },
  { city: "Abu Dhabi", state: null, postal: "00000", country: "AE", lat: 24.4539, lng: 54.3773 },
  { city: "Kathmandu", state: null, postal: "44600", country: "NP", lat: 27.7172, lng: 85.324 },
  { city: "Dhaka", state: null, postal: "1000", country: "BD", lat: 23.8103, lng: 90.4125 },
  { city: "Colombo", state: null, postal: "00100", country: "LK", lat: 6.9271, lng: 79.8612 },
  { city: "Singapore", state: null, postal: "018956", country: "SG", lat: 1.3521, lng: 103.8198 },
  { city: "London", state: null, postal: "EC1A 1BB", country: "GB", lat: 51.5074, lng: -0.1278 },
  { city: "New York", state: "NY", postal: "10001", country: "US", lat: 40.7128, lng: -74.006 },
];

/** Major sorting hubs, used for demo routes. */
export const HUB_CITIES = ["Delhi", "Mumbai", "Bengaluru", "Kolkata", "Hyderabad", "Nagpur", "Chennai", "Ahmedabad"];

const ALL = [...INDIAN_PLACES, ...INTERNATIONAL_PLACES];

export function findPlace(city: string): Place | undefined {
  const c = city.toLowerCase();
  return ALL.find((p) => p.city.toLowerCase() === c);
}

/**
 * Best-effort coordinates for a courier location string such as "Delhi_Airport_GW (Delhi)",
 * "BLR/Hoskote Hub" or "Mumbai". Returns null when no known city is mentioned.
 */
export function locateText(text: string | null | undefined): { lat: number; lng: number; city: string } | null {
  if (!text) return null;
  const t = text.toLowerCase().replace(/[_/()-]/g, " ");
  // Longest names first so "New Delhi" beats "Delhi" and "Navi Mumbai" beats nothing.
  const candidates = ALL.flatMap((p) => [p.city, ...(p.aliases ?? [])].map((name) => ({ name: name.toLowerCase().replace(/_/g, " ").trim(), p }))).sort(
    (a, b) => b.name.length - a.name.length,
  );
  for (const { name, p } of candidates) {
    if (name.length < 3) continue;
    const re = new RegExp(`(^|[^a-z])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`);
    if (re.test(t)) return { lat: p.lat, lng: p.lng, city: p.city };
  }
  return null;
}
