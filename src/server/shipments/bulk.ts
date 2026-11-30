import { z } from "zod";

/**
 * Bulk "add shipments by tracking ID": parse rows pasted from Excel / Google Sheets (tab
 * separated) or a CSV file (e.g. an export from the Delhivery One or Ekart panel) into validated
 * shipment rows. Pure, so it's unit-tested; the server action re-parses (never trusts the client).
 */
export const MAX_BULK_ROWS = 500;

export interface CourierOption {
  id: string;
  code: string;
  name: string;
}

export interface BulkRow {
  line: number;
  courierId: string | null;
  courierName: string | null;
  awb: string;
  orderNo: string;
  name: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  errors: string[];
}

export interface BulkParseResult {
  rows: BulkRow[];
  /** Columns recognised, e.g. { awb: "Waybill", orderNo: "Order ID" }, for the preview. */
  columns: Partial<Record<Field, string>>;
  problems: string[];
}

type Field = "awb" | "courier" | "orderNo" | "name" | "phone" | "address" | "city" | "state" | "pincode";

/** Header names (lower-case, letters and digits only) recognised for each field. */
const ALIASES: Record<Field, string[]> = {
  awb: ["awb", "awbno", "awbnumber", "awbnum", "waybill", "waybillno", "waybillnumber", "trackingid", "trackingno", "trackingnumber", "tracking", "trackingcode", "lrno", "wbn"],
  courier: ["courier", "couriername", "carrier", "carriername", "courierpartner", "logisticspartner", "partner", "shippingpartner"],
  orderNo: ["orderno", "ordernumber", "orderid", "order", "referenceno", "referencenumber", "refno", "reference", "clientorderid"],
  name: ["name", "customer", "customername", "consignee", "consigneename", "buyername", "recipient", "recipientname"],
  phone: ["phone", "mobile", "mobileno", "phoneno", "phonenumber", "contact", "contactno", "consigneephone", "customerphone"],
  address: ["address", "address1", "addressline1", "consigneeaddress", "shippingaddress", "deliveryaddress"],
  city: ["city", "destination", "destinationcity", "consigneecity"],
  state: ["state", "destinationstate", "consigneestate"],
  pincode: ["pincode", "pin", "pincodeno", "zip", "zipcode", "postalcode", "postcode", "destinationpincode", "consigneepincode"],
};

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const clean = (v: string | undefined) => {
  const t = (v ?? "").trim();
  return t === "" ? null : t;
};

const awbSchema = z
  .string()
  .min(4, "tracking ID looks too short")
  .max(40, "tracking ID is too long")
  .regex(/^[A-Za-z0-9-]+$/, "tracking ID may only contain letters, digits and '-'");

/** Split text into rows of cells. Tab-separated if the header has a tab, else CSV (quotes ok). */
export function splitTable(text: string): string[][] {
  const normalized = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const firstLine = normalized.split("\n", 1)[0] ?? "";
  const delimiter = firstLine.includes("\t") ? "\t" : firstLine.includes(";") && !firstLine.includes(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (quoted) {
      if (ch === '"' && normalized[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Excel turns long numeric AWBs into "1.23457E+13": those can't be recovered. */
const SCIENTIFIC = /^\d+(\.\d+)?e\+\d+$/i;

/** Exact code/name match, else the one courier whose code appears in the text (never a guess between two). */
export function findCourier(value: string, couriers: CourierOption[]): CourierOption | null {
  const k = key(value);
  if (!k) return null;
  const exact = couriers.find((c) => key(c.code) === k || key(c.name) === k);
  if (exact) return exact;
  const partial = couriers.filter((c) => k.includes(key(c.code)));
  return partial.length === 1 ? partial[0]! : null;
}

export type RowValues = Partial<Record<Field, string | null | undefined>>;

/** Validate one shipment (from a sheet row or the single-add form). */
export function buildRow(values: RowValues, couriers: CourierOption[], defaultCourier: CourierOption | null, line: number): BulkRow {
  const get = (f: Field) => clean(values[f] ?? undefined);
  const errors: string[] = [];
  const awb = (get("awb") ?? "").replace(/\s+/g, "");
  if (!awb) errors.push("missing tracking ID");
  else if (SCIENTIFIC.test(awb)) errors.push("tracking ID was changed by Excel into a number like 1.23E+13: format that column as Text and copy it again");
  else {
    const ok = awbSchema.safeParse(awb);
    if (!ok.success) errors.push(ok.error.issues[0]!.message);
  }

  const courierText = get("courier");
  const courier = courierText ? findCourier(courierText, couriers) : defaultCourier;
  if (courierText && !courier) errors.push(`unknown courier "${courierText}" (use ${couriers.map((c) => c.name).join(", ")})`);
  if (!courierText && !courier) errors.push("no courier: add a Courier column or choose a default courier");

  const pincode = get("pincode")?.replace(/\s/g, "") ?? null;
  if (pincode && !/^\d{6}$/.test(pincode)) errors.push(`pincode "${pincode}" should be 6 digits`);

  return {
    line,
    courierId: courier?.id ?? null,
    courierName: courier?.name ?? courierText,
    awb,
    orderNo: get("orderNo") ?? awb,
    name: get("name"),
    phone: get("phone"),
    address: get("address"),
    city: get("city"),
    state: get("state"),
    pincode,
    errors,
  };
}

export function parseBulkShipments(text: string, couriers: CourierOption[], defaultCourierId: string | null): BulkParseResult {
  const table = splitTable(text);
  const problems: string[] = [];
  if (table.length === 0) return { rows: [], columns: {}, problems: ["Nothing to import: paste rows or choose a file."] };

  // Header row if any cell is a known column name; otherwise one tracking ID per line.
  const header = table[0]!.map(key);
  const index: Partial<Record<Field, number>> = {};
  for (const field of Object.keys(ALIASES) as Field[]) {
    const i = header.findIndex((h) => ALIASES[field].includes(h));
    if (i >= 0) index[field] = i;
  }
  const hasHeader = index.awb !== undefined;
  if (!hasHeader && table[0]!.length > 1) {
    problems.push(
      "No tracking ID column found. Name it e.g. \"AWB\", \"Waybill\" or \"Tracking ID\" (other columns: Courier, Order No, Name, Phone, Address, City, State, Pincode).",
    );
    return { rows: [], columns: {}, problems };
  }
  if (!hasHeader) index.awb = 0;
  const columns: Partial<Record<Field, string>> = {};
  if (hasHeader) for (const [f, i] of Object.entries(index)) columns[f as Field] = table[0]![i]!.trim();

  const body = hasHeader ? table.slice(1) : table;
  if (body.length > MAX_BULK_ROWS) {
    problems.push(`Only the first ${MAX_BULK_ROWS} rows are read per import (found ${body.length}); import the rest separately.`);
  }
  const defaultCourier = couriers.find((c) => c.id === defaultCourierId) ?? null;
  const seen = new Map<string, number>();

  const rows = body.slice(0, MAX_BULK_ROWS).map((cells, n): BulkRow => {
    const values: RowValues = {};
    for (const [f, i] of Object.entries(index)) values[f as Field] = cells[i!];
    const row = buildRow(values, couriers, defaultCourier, (hasHeader ? 2 : 1) + n);
    const dupKey = `${row.courierId ?? "?"}|${row.awb.toUpperCase()}`;
    if (row.awb && seen.has(dupKey)) row.errors.push(`same tracking ID as line ${seen.get(dupKey)}`);
    else if (row.awb) seen.set(dupKey, row.line);
    return row;
  });

  if (rows.length === 0) problems.push("The header row was found but there are no rows below it.");
  return { rows, columns, problems };
}
