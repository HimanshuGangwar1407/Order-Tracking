/**
 * Address verification (pure: unit-tested).
 * - Website orders shipped by a courier: the Shopify shipping address vs the consignee on the courier
 *   shipment → Verified / Minor difference / Mismatch / Missing data.
 * - Direct / Phone orders (no Shopify address): address quality → OK / Issues.
 */
import { last10 } from "./matching";

export type AddressStatus = "VERIFIED" | "MINOR" | "MISMATCH" | "MISSING" | "OK" | "ISSUES" | "NONE";

export interface Address {
  name: string | null;
  phone: string | null;
  line: string | null;
  city: string | null;
  state: string | null;
  pin: string | null;
}

export interface FieldCheck {
  field: "Name" | "Phone" | "PIN code" | "City" | "State" | "Address";
  shopify: string | null;
  courier: string | null;
  result: "match" | "minor" | "mismatch" | "missing";
}

export interface AddressCheck {
  status: AddressStatus;
  /** 0–1, how alike the address lines are. */
  score: number | null;
  fields: FieldCheck[];
  problems: string[];
}

export const ADDRESS_LABEL: Record<AddressStatus, string> = { VERIFIED: "Verified", MINOR: "Minor difference", MISMATCH: "Mismatch", MISSING: "Missing data", OK: "OK", ISSUES: "Address issues", NONE: "—" };
/** Counts as an address issue (Address Issues card). */
export const isAddressIssue = (s: AddressStatus) => s === "MISMATCH" || s === "MISSING" || s === "ISSUES";

const SHORT_FORMS: Record<string, string> = {
  rd: "road", st: "street", nr: "near", opp: "opposite", ngr: "nagar", hno: "house", h: "house", no: "number", vill: "village", vil: "village", vpo: "village", po: "post",
  dist: "district", distt: "district", teh: "tehsil", tah: "tehsil", apt: "apartment", appt: "apartment", bldg: "building", sec: "sector", sect: "sector", col: "colony",
  mohalla: "mohalla", mohala: "mohalla", mohalah: "mohalla", chowk: "chowk", chk: "chowk", mkt: "market", marg: "road", gali: "lane", ln: "lane", flr: "floor", fl: "floor",
  blk: "block", ph: "phase", extn: "extension", ext: "extension", pin: "", india: "",
};

/** Lowercase, no punctuation, common Indian short forms written out. */
export function normalise(s: string | null | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean)
    .map((w) => (w in SHORT_FORMS ? SHORT_FORMS[w]! : w))
    .filter(Boolean)
    .join(" ");
}

/** How alike two texts are, 0–1: overlap of their words (Dice), so word order doesn't matter. */
export function similarity(a: string | null | undefined, b: string | null | undefined): number {
  const x = new Set(normalise(a).split(" ").filter(Boolean));
  const y = new Set(normalise(b).split(" ").filter(Boolean));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return Math.round(((2 * both) / (x.size + y.size)) * 100) / 100;
}

const STATE_ALIASES: Record<string, string> = {
  up: "uttar pradesh", mp: "madhya pradesh", hp: "himachal pradesh", ap: "andhra pradesh", jk: "jammu and kashmir", "jammu kashmir": "jammu and kashmir", "j k": "jammu and kashmir",
  tn: "tamil nadu", wb: "west bengal", uk: "uttarakhand", uttaranchal: "uttarakhand", orissa: "odisha", or: "odisha", od: "odisha", pb: "punjab", hr: "haryana", rj: "rajasthan",
  gj: "gujarat", mh: "maharashtra", ka: "karnataka", kl: "kerala", ts: "telangana", tg: "telangana", br: "bihar", jh: "jharkhand", cg: "chhattisgarh", ct: "chhattisgarh", chattisgarh: "chhattisgarh",
  as: "assam", dl: "delhi", "new delhi": "delhi", "nct of delhi": "delhi", "delhi nct": "delhi", ga: "goa", pondicherry: "puducherry", py: "puducherry", ch: "chandigarh",
  "andaman nicobar": "andaman and nicobar islands", "andaman and nicobar": "andaman and nicobar islands", "dadra and nagar haveli": "dadra and nagar haveli and daman and diu", "daman and diu": "dadra and nagar haveli and daman and diu",
};
export function normState(s: string | null | undefined): string | null {
  const n = normalise(s).replace(/\s+/g, " ").trim();
  if (!n) return null;
  return STATE_ALIASES[n] ?? n;
}

/**
 * States a PIN code's first two digits belong to (India Post postal circles). Where a circle spans
 * two states (e.g. 24x/26x: Uttar Pradesh and Uttarakhand), both are allowed.
 */
const PIN_PREFIX_STATES: Record<string, string[]> = {
  "11": ["delhi"], "12": ["haryana"], "13": ["haryana", "punjab"], "14": ["punjab"], "15": ["punjab"], "16": ["punjab", "chandigarh", "haryana"], "17": ["himachal pradesh"],
  "18": ["jammu and kashmir"], "19": ["jammu and kashmir", "ladakh"], "20": ["uttar pradesh"], "21": ["uttar pradesh"], "22": ["uttar pradesh"], "23": ["uttar pradesh"],
  "24": ["uttar pradesh", "uttarakhand"], "25": ["uttar pradesh"], "26": ["uttar pradesh", "uttarakhand"], "27": ["uttar pradesh"], "28": ["uttar pradesh"],
  "30": ["rajasthan"], "31": ["rajasthan"], "32": ["rajasthan"], "33": ["rajasthan"], "34": ["rajasthan"], "36": ["gujarat"], "37": ["gujarat"], "38": ["gujarat"],
  "39": ["gujarat", "dadra and nagar haveli and daman and diu"], "40": ["maharashtra", "goa"], "41": ["maharashtra"], "42": ["maharashtra"], "43": ["maharashtra"], "44": ["maharashtra"],
  "45": ["madhya pradesh"], "46": ["madhya pradesh"], "47": ["madhya pradesh"], "48": ["madhya pradesh"], "49": ["chhattisgarh"], "50": ["telangana", "andhra pradesh"],
  "51": ["andhra pradesh", "telangana"], "52": ["andhra pradesh"], "53": ["andhra pradesh"], "56": ["karnataka"], "57": ["karnataka"], "58": ["karnataka"], "59": ["karnataka"],
  "60": ["tamil nadu", "puducherry"], "61": ["tamil nadu"], "62": ["tamil nadu"], "63": ["tamil nadu"], "64": ["tamil nadu"], "67": ["kerala"], "68": ["kerala", "lakshadweep"],
  "69": ["kerala"], "70": ["west bengal"], "71": ["west bengal"], "72": ["west bengal"], "73": ["west bengal", "sikkim"], "74": ["west bengal", "andaman and nicobar islands"],
  "75": ["odisha"], "76": ["odisha"], "77": ["odisha"], "78": ["assam"], "79": ["arunachal pradesh", "meghalaya", "manipur", "mizoram", "nagaland", "tripura", "assam"],
  "80": ["bihar"], "81": ["bihar", "jharkhand"], "82": ["bihar", "jharkhand"], "83": ["jharkhand", "bihar"], "84": ["bihar"], "85": ["bihar", "jharkhand"],
};
export function pinMatchesState(pin: string | null | undefined, state: string | null | undefined): boolean | null {
  const p = validPin(pin);
  const s = normState(state);
  if (!p || !s) return null;
  const allowed = PIN_PREFIX_STATES[p.slice(0, 2)];
  return allowed ? allowed.includes(s) : null;
}

export const validPin = (pin: string | null | undefined) => {
  const p = (pin ?? "").replace(/\s+/g, "");
  return /^[1-9]\d{5}$/.test(p) ? p : null;
};
/** A valid Indian mobile number: 10 digits starting 6–9 (after +91 / 0). */
export const validMobile = (phone: string | null | undefined) => {
  const p = last10(phone);
  return p && /^[6-9]\d{9}$/.test(p) ? p : null;
};

const sameCity = (a: string | null, b: string | null) => {
  const x = normalise(a);
  const y = normalise(b);
  return x === y || (x.length > 2 && y.length > 2 && (x.includes(y) || y.includes(x)));
};

/** Couriers hide some consignee details in their APIs (Shipway: "xxxxxxxx"): treated as not reported. */
export const isMasked = (v: string | null | undefined) => !v || /^[x*•.\s-]+$/i.test(v.trim()) || /x{5,}/i.test(v);
const unmask = (v: string | null) => (isMasked(v) ? null : v);

/** Shopify shipping address vs the courier's consignee. */
export function compareAddresses(shopify: Address, courierIn: Address): AddressCheck {
  const courier: Address = { name: unmask(courierIn.name), phone: unmask(courierIn.phone), line: unmask(courierIn.line), city: unmask(courierIn.city), state: unmask(courierIn.state), pin: unmask(courierIn.pin) };
  const fields: FieldCheck[] = [];
  const add = (field: FieldCheck["field"], s: string | null, c: string | null, result: FieldCheck["result"]) => fields.push({ field, shopify: s, courier: c, result });
  const courierEmpty = !courier.pin && !courier.phone && !courier.line && !courier.name;
  if (courierEmpty) return { status: "MISSING", score: null, fields: [], problems: ["The courier shipment has no consignee details yet"] };

  const sp = last10(shopify.phone);
  const cp = last10(courier.phone);
  add("Phone", shopify.phone, courier.phone, !sp || !cp ? "missing" : sp === cp ? "match" : "mismatch");
  const sPin = validPin(shopify.pin);
  const cPin = validPin(courier.pin);
  add("PIN code", shopify.pin, courier.pin, !sPin || !cPin ? "missing" : sPin === cPin ? "match" : "mismatch");
  add("City", shopify.city, courier.city, !shopify.city || !courier.city ? "missing" : normalise(shopify.city) === normalise(courier.city) ? "match" : sameCity(shopify.city, courier.city) || similarity(shopify.city, courier.city) >= 0.5 ? "minor" : "mismatch");
  const ss = normState(shopify.state);
  const cs = normState(courier.state);
  add("State", shopify.state, courier.state, !ss || !cs ? "missing" : ss === cs ? "match" : "mismatch");
  const nameSim = similarity(shopify.name, courier.name);
  add("Name", shopify.name, courier.name, !shopify.name || !courier.name ? "missing" : nameSim >= 0.99 ? "match" : nameSim >= 0.5 ? "minor" : "mismatch");
  const score = shopify.line && courier.line ? similarity(shopify.line, courier.line) : null;
  add("Address", shopify.line, courier.line, score === null ? "missing" : score >= 0.9 ? "match" : score >= 0.5 ? "minor" : "mismatch");

  // Mismatch: a different PIN, phone or city (where the parcel goes). Name / address wording and the
  // state spelling are "minor". Missing pieces on either side: "missing data" unless something mismatches.
  // A city named differently under the same PIN is the same place (Bangalore / Bengaluru, town /
  // district): minor. It is a mismatch only when the PINs don't confirm the place.
  const samePin = Boolean(sPin && cPin && sPin === cPin);
  const city = fields.find((f) => f.field === "City")!;
  if (samePin && city.result === "mismatch") city.result = "minor";
  const hard = fields.filter((f) => (f.field === "PIN code" || f.field === "Phone" || f.field === "City") && f.result === "mismatch");
  // Missing data = the destination PIN can't be compared. Other details a courier doesn't report (or
  // hides) are listed, but don't decide the status: what is there is compared.
  const status: AddressStatus = hard.length ? "MISMATCH" : fields.find((f) => f.field === "PIN code")!.result === "missing" ? "MISSING" : fields.some((f) => f.result === "minor" || f.result === "mismatch") ? "MINOR" : "VERIFIED";
  const problems = fields
    .filter((f) => f.result !== "match")
    .map((f) => `${f.field}: ${f.result === "missing" ? (f.courier ? "not on the Shopify order" : "not reported by the courier") : f.result === "minor" ? "spelt differently" : "different"}`);
  return { status, score, fields, problems };
}

/** Address quality for an order without a Shopify address. `directory` = city / state looked up for the PIN. */
export function addressQuality(a: Address, directory?: { city: string | null; state: string | null } | null): AddressCheck {
  const problems: string[] = [];
  const pin = validPin(a.pin);
  if (!pin) problems.push("PIN code is not a valid 6-digit PIN");
  else {
    const st = pinMatchesState(pin, a.state);
    if (st === false) problems.push(`PIN ${pin} isn't in ${a.state}`);
    if (directory?.state && a.state && normState(directory.state) !== normState(a.state)) problems.push(`PIN ${pin} is in ${directory.state}, not ${a.state}`);
    // Town names under one PIN vary (village / tehsil / district), so the city isn't checked against the directory.
  }
  // Details the courier hides (Shipway: "xxxxxxxx") can't be judged: not counted as problems.
  if (a.phone && !isMasked(a.phone) && !validMobile(a.phone)) problems.push("Phone is not a valid 10-digit Indian mobile number");
  if (!a.phone) problems.push("Phone is missing");
  if (!isMasked(a.line) || !a.line) {
    const words = normalise(a.line).split(" ").filter(Boolean);
    if (words.length < 2 || normalise(a.line).length < 8) problems.push("House / street details are missing");
  }
  return { status: problems.length ? "ISSUES" : "OK", score: null, fields: [], problems: [...new Set(problems)] };
}
