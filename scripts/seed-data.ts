/** Static demo data for the seed script (fictional people and addresses). */

export const DEMO_USERS = [
  { email: "admin@example.com", role: "admin", fullName: "Demo Admin" },
  { email: "dispatch@example.com", role: "dispatch", fullName: "Demo Dispatch" },
  { email: "sales@example.com", role: "sales", fullName: "Demo Customer Service" },
  { email: "management@example.com", role: "management", fullName: "Demo Manager" },
] as const;

/** Real courier names, but driven by the mock adapter until real API keys are added. */
export const DEMO_COURIERS = [
  { code: "shiprocket", name: "Shiprocket", awbPrefix: "SR", domestic: true },
  { code: "delhivery", name: "Delhivery", awbPrefix: "DL", domestic: true },
  { code: "bluedart", name: "Blue Dart", awbPrefix: "BD", domestic: true },
  { code: "dtdc", name: "DTDC", awbPrefix: "DT", domestic: true },
  { code: "dhl", name: "DHL Express", awbPrefix: "DH", domestic: false },
  { code: "fedex", name: "FedEx", awbPrefix: "FX", domestic: false },
  { code: "aramex", name: "Aramex", awbPrefix: "AX", domestic: false },
] as const;

export const DEMO_PRODUCTS = [
  { sku: "BTL-750-STL", name: "Steel Water Bottle 750 ml" },
  { sku: "BTL-500-GLS", name: "Glass Bottle 500 ml" },
  { sku: "MUG-350-CER", name: "Ceramic Mug 350 ml" },
  { sku: "LBX-2C-BLU", name: "Lunch Box 2-Compartment, Blue" },
  { sku: "TWL-BTH-WHT", name: "Bath Towel, White" },
  { sku: "BAG-TOT-CNV", name: "Canvas Tote Bag" },
  { sku: "LMP-DSK-LED", name: "LED Desk Lamp" },
  { sku: "SPK-BT-MINI", name: "Mini Bluetooth Speaker" },
  { sku: "CHR-USB-C30", name: "USB-C Charger 30 W" },
  { sku: "NTB-A5-DOT", name: "A5 Dotted Notebook" },
  { sku: "PEN-GEL-BLK", name: "Gel Pen Set, Black (10)" },
  { sku: "CSE-PHN-CLR", name: "Clear Phone Case" },
] as const;

export interface DemoPlace {
  city: string;
  state: string | null;
  postal: string;
  country: string;
  currency: string;
  phonePrefix: string;
}

export const DOMESTIC_PLACES: DemoPlace[] = [
  { city: "Mumbai", state: "Maharashtra", postal: "400001", country: "IN", currency: "INR", phonePrefix: "+91 9" },
  { city: "Delhi", state: "Delhi", postal: "110001", country: "IN", currency: "INR", phonePrefix: "+91 9" },
  { city: "Bengaluru", state: "Karnataka", postal: "560001", country: "IN", currency: "INR", phonePrefix: "+91 8" },
  { city: "Chennai", state: "Tamil Nadu", postal: "600001", country: "IN", currency: "INR", phonePrefix: "+91 9" },
  { city: "Kolkata", state: "West Bengal", postal: "700001", country: "IN", currency: "INR", phonePrefix: "+91 7" },
  { city: "Hyderabad", state: "Telangana", postal: "500001", country: "IN", currency: "INR", phonePrefix: "+91 9" },
  { city: "Pune", state: "Maharashtra", postal: "411001", country: "IN", currency: "INR", phonePrefix: "+91 8" },
  { city: "Ahmedabad", state: "Gujarat", postal: "380001", country: "IN", currency: "INR", phonePrefix: "+91 9" },
  { city: "Jaipur", state: "Rajasthan", postal: "302001", country: "IN", currency: "INR", phonePrefix: "+91 7" },
  { city: "Lucknow", state: "Uttar Pradesh", postal: "226001", country: "IN", currency: "INR", phonePrefix: "+91 9" },
];

export const INTERNATIONAL_PLACES: DemoPlace[] = [
  { city: "Amsterdam", state: null, postal: "1012 AB", country: "NL", currency: "EUR", phonePrefix: "+31 6" },
  { city: "Rotterdam", state: null, postal: "3011 AD", country: "NL", currency: "EUR", phonePrefix: "+31 6" },
  { city: "Berlin", state: null, postal: "10115", country: "DE", currency: "EUR", phonePrefix: "+49 15" },
  { city: "Frankfurt", state: null, postal: "60311", country: "DE", currency: "EUR", phonePrefix: "+49 17" },
  { city: "London", state: null, postal: "EC1A 1BB", country: "GB", currency: "GBP", phonePrefix: "+44 7" },
  { city: "Manchester", state: null, postal: "M1 1AE", country: "GB", currency: "GBP", phonePrefix: "+44 7" },
  { city: "Dubai", state: null, postal: "00000", country: "AE", currency: "AED", phonePrefix: "+971 5" },
  { city: "Abu Dhabi", state: null, postal: "00000", country: "AE", currency: "AED", phonePrefix: "+971 5" },
  { city: "New York", state: "NY", postal: "10001", country: "US", currency: "USD", phonePrefix: "+1 212" },
  { city: "Chicago", state: "IL", postal: "60601", country: "US", currency: "USD", phonePrefix: "+1 312" },
  { city: "Singapore", state: null, postal: "018956", country: "SG", currency: "SGD", phonePrefix: "+65 8" },
];

export const FIRST_NAMES = [
  "Aarav", "Diya", "Rohan", "Priya", "Vikram", "Ananya", "Kabir", "Meera", "Arjun", "Ishita",
  "Sanne", "Daan", "Lena", "Jonas", "Oliver", "Amelia", "Omar", "Fatima", "James", "Sofia", "Wei", "Mei",
];
export const LAST_NAMES = [
  "Sharma", "Patel", "Iyer", "Reddy", "Gupta", "Nair", "Singh", "Das", "de Vries", "Jansen",
  "Müller", "Schmidt", "Smith", "Brown", "Al Mansoori", "Haddad", "Johnson", "Garcia", "Tan", "Lim",
];
export const COMPANIES = [null, null, null, "Northwind Retail", "Blue Lotus Stores", "Greenleaf Traders", "Harbour Supplies"];
export const STREETS = ["MG Road", "Station Road", "Park Street", "Main Street", "Market Lane", "Harbour Way", "Lake View Road", "Church Street"];
