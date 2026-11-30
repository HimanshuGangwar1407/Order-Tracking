import ExcelJS from "exceljs";
import { splitTable } from "./bulk";
import { shipmentInputSchema, type ShipmentInput } from "./create";

/**
 * Spreadsheet import (CSV or .xlsx): one row per product line; rows with the same order number
 * (and courier) become one shipment with several products. Pure parsing/validation; saving is
 * done with `createShipment` per valid shipment.
 */
export const IMPORT_COLUMNS = [
  { key: "order_no", label: "Order No", required: true, example: "ORD-1001", help: "Same order number on several rows = several products in one shipment" },
  { key: "invoice_no", label: "Invoice No", required: false, example: "INV/26-27/0001", help: "" },
  { key: "courier", label: "Courier", required: true, example: "Delhivery", help: "Delhivery, Ekart or Shipway" },
  { key: "awb", label: "AWB", required: false, example: "1490012345678", help: "Leave empty to save as a draft (or book with the courier)" },
  { key: "customer_name", label: "Customer Name", required: true, example: "Ravi Kumar", help: "" },
  { key: "customer_company", label: "Company", required: false, example: "Sai Distributors", help: "" },
  { key: "phone", label: "Phone", required: false, example: "+91 9876543210", help: "" },
  { key: "email", label: "Email", required: false, example: "ravi@example.com", help: "" },
  { key: "address1", label: "Address", required: true, example: "12, MG Road", help: "" },
  { key: "address2", label: "Address 2", required: false, example: "Near City Hospital", help: "" },
  { key: "city", label: "City", required: true, example: "Pune", help: "" },
  { key: "state", label: "State", required: false, example: "Maharashtra", help: "" },
  { key: "postal_code", label: "PIN Code", required: true, example: "411001", help: "6 digits in India" },
  { key: "country", label: "Country", required: false, example: "IN", help: "2-letter code; empty = IN" },
  { key: "weight_kg", label: "Weight (kg)", required: false, example: "1.2", help: "" },
  { key: "length_cm", label: "Length (cm)", required: false, example: "30", help: "" },
  { key: "width_cm", label: "Width (cm)", required: false, example: "20", help: "" },
  { key: "height_cm", label: "Height (cm)", required: false, example: "10", help: "" },
  { key: "declared_value", label: "Declared Value", required: false, example: "1299", help: "" },
  { key: "payment_type", label: "Payment", required: false, example: "Prepaid", help: "Prepaid or COD; empty = Prepaid" },
  { key: "cod_amount", label: "COD Amount", required: false, example: "", help: "Required for COD" },
  { key: "sku", label: "SKU", required: false, example: "NUT-MULTI-60", help: "" },
  { key: "product_name", label: "Product Name", required: false, example: "Multivitamin Tablets (60)", help: "" },
  { key: "batch_no", label: "Batch No", required: false, example: "B2611-034", help: "" },
  { key: "qty", label: "Qty", required: false, example: "2", help: "" },
] as const;
type ColKey = (typeof IMPORT_COLUMNS)[number]["key"];

const ALIASES: Partial<Record<ColKey, string[]>> = {
  order_no: ["orderno", "ordernumber", "orderid", "order", "referenceno", "refno"],
  invoice_no: ["invoiceno", "invoicenumber", "invoice"],
  courier: ["courier", "couriername", "carrier", "courierpartner"],
  awb: ["awb", "awbno", "awbnumber", "waybill", "trackingid", "trackingno", "trackingnumber"],
  customer_name: ["customername", "customer", "name", "consigneename", "consignee", "contactname"],
  customer_company: ["company", "companyname", "distributor"],
  phone: ["phone", "mobile", "phonenumber", "mobileno", "contact"],
  email: ["email", "emailid"],
  address1: ["address", "address1", "addressline1", "shippingaddress"],
  address2: ["address2", "addressline2", "landmark"],
  city: ["city"],
  state: ["state"],
  postal_code: ["pincode", "pin", "zip", "zipcode", "postalcode", "postcode"],
  country: ["country", "countrycode"],
  weight_kg: ["weightkg", "weight"],
  length_cm: ["lengthcm", "length"],
  width_cm: ["widthcm", "width", "breadth"],
  height_cm: ["heightcm", "height"],
  declared_value: ["declaredvalue", "value", "ordervalue", "invoicevalue", "amount"],
  payment_type: ["payment", "paymenttype", "paymentmode", "paymentmethod"],
  cod_amount: ["codamount", "cod", "codvalue"],
  sku: ["sku", "productcode", "itemcode"],
  product_name: ["productname", "product", "item", "itemname", "description"],
  batch_no: ["batchno", "batch", "lot", "lotno", "batchnumber"],
  qty: ["qty", "quantity", "units"],
};

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export interface ImportCourier {
  id: string;
  name: string;
  code: string;
}

export interface ImportShipment {
  /** Spreadsheet line numbers (1 = header) that make up this shipment. */
  lines: number[];
  orderNo: string;
  courierName: string;
  awb: string | null;
  customer: string;
  city: string;
  products: number;
  input: ShipmentInput | null;
  errors: string[];
}

/** Read a CSV/TSV text or an .xlsx file into rows of cells. */
export async function readSpreadsheet(name: string, data: ArrayBuffer): Promise<string[][]> {
  if (/\.xlsx$/i.test(name)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(data);
    const ws = wb.worksheets.find((w) => w.rowCount > 0) ?? wb.worksheets[0];
    if (!ws) return [];
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      for (let c = 1; c <= ws.columnCount; c++) cells.push(cellText(row.getCell(c).value));
      rows.push(cells);
    });
    return rows.filter((r) => r.some((c) => c.trim() !== ""));
  }
  if (/\.xls$/i.test(name)) throw new Error("Old .xls files aren't supported: save the file as .xlsx or CSV.");
  return splitTable(new TextDecoder().decode(data));
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isInteger(v) ? v.toFixed(0) : String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("text" in v && typeof v.text === "string") return v.text;
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("hyperlink" in v && "text" in v) return String(v.text);
  }
  return String(v);
}

export function parseImport(table: string[][], couriers: ImportCourier[], opts: { maxShipments?: number } = {}): { shipments: ImportShipment[]; problems: string[]; columns: string[] } {
  const problems: string[] = [];
  if (table.length < 2) return { shipments: [], problems: ["The file is empty or has only a header row. Download the template to see the expected columns."], columns: [] };
  const header = table[0]!.map(key);
  const index = new Map<ColKey, number>();
  for (const col of IMPORT_COLUMNS) {
    const names = [key(col.label), ...(ALIASES[col.key] ?? [])];
    const i = header.findIndex((h) => names.includes(h));
    if (i >= 0) index.set(col.key, i);
  }
  const missing = IMPORT_COLUMNS.filter((c) => c.required && !index.has(c.key)).map((c) => c.label);
  if (missing.length) {
    return { shipments: [], problems: [`Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. Download the template to see the expected columns.`], columns: [] };
  }

  // Group lines into shipments by order number + courier.
  const groups = new Map<string, { lines: number[]; rows: Map<ColKey, string>[] }>();
  table.slice(1).forEach((cells, n) => {
    const row = new Map<ColKey, string>();
    for (const [k, i] of index) row.set(k, (cells[i] ?? "").trim());
    if ([...row.values()].every((v) => v === "")) return;
    const g = `${row.get("order_no") ?? ""}|${(row.get("courier") ?? "").toLowerCase()}|${(row.get("awb") ?? "").toUpperCase()}`;
    const entry = groups.get(g) ?? { lines: [], rows: [] };
    entry.lines.push(n + 2);
    entry.rows.push(row);
    groups.set(g, entry);
  });
  const max = opts.maxShipments ?? 1000;
  if (groups.size > max) problems.push(`Only the first ${max} shipments are imported per file (found ${groups.size}).`);

  const shipments: ImportShipment[] = [];
  const awbSeen = new Map<string, number>();
  for (const { lines, rows } of [...groups.values()].slice(0, max)) {
    const first = rows[0]!;
    const g = (k: ColKey) => first.get(k) ?? "";
    const errors: string[] = [];
    const courierText = g("courier");
    const courier = couriers.find((c) => key(c.name) === key(courierText) || key(c.code) === key(courierText));
    if (!courierText) errors.push("Courier is empty");
    else if (!courier) errors.push(`Unknown courier "${courierText}" (use ${couriers.map((c) => c.name).join(", ")})`);
    const awb = g("awb").replace(/\s+/g, "");
    if (/^\d+(\.\d+)?e\+\d+$/i.test(awb)) errors.push("The AWB was changed by Excel into a number like 1.23E+13: format the AWB column as Text");
    if (awb) {
      const dup = awbSeen.get(`${courier?.id}|${awb.toUpperCase()}`);
      if (dup) errors.push(`Same AWB as line ${dup}`);
      else awbSeen.set(`${courier?.id}|${awb.toUpperCase()}`, lines[0]!);
    }
    const payment = /cod|cash/i.test(g("payment_type")) ? "COD" : "PREPAID";
    const items = rows
      .filter((r) => (r.get("sku") ?? "") !== "" || (r.get("product_name") ?? "") !== "")
      .map((r) => ({ sku: r.get("sku") || r.get("product_name") || "", name: r.get("product_name") || r.get("sku") || "", batch_no: r.get("batch_no") || null, qty: r.get("qty") || "1" }));
    const candidate = {
      mode: awb ? "track" : "draft",
      courier_id: courier?.id ?? null,
      awb: awb || null,
      order_no: g("order_no"),
      invoice_no: g("invoice_no") || null,
      customer_name: g("customer_name"),
      customer_company: g("customer_company") || null,
      phone: g("phone") || null,
      email: g("email") || "",
      address1: g("address1"),
      address2: g("address2") || null,
      city: g("city"),
      state: g("state") || null,
      postal_code: g("postal_code").replace(/\s+/g, ""),
      country: g("country") || "IN",
      weight_kg: g("weight_kg"),
      length_cm: g("length_cm"),
      width_cm: g("width_cm"),
      height_cm: g("height_cm"),
      declared_value: g("declared_value"),
      currency: "INR",
      payment_type: payment,
      cod_amount: g("cod_amount") || (payment === "COD" ? g("declared_value") : ""),
      items,
    };
    const parsed = shipmentInputSchema.safeParse(candidate);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "courier_id" && !courierText) continue; // already reported
        const where = issue.path[0] === "items" && typeof issue.path[1] === "number" ? `line ${lines[issue.path[1]] ?? lines[0]}: ` : "";
        errors.push(`${where}${issue.message}`);
      }
    }
    shipments.push({
      lines,
      orderNo: g("order_no"),
      courierName: courier?.name ?? courierText,
      awb: awb || null,
      customer: g("customer_name"),
      city: g("city"),
      products: items.length,
      input: parsed.success && errors.length === 0 ? parsed.data : null,
      errors: [...new Set(errors)],
    });
  }
  return { shipments, problems, columns: [...index.keys()].map((k) => IMPORT_COLUMNS.find((c) => c.key === k)!.label) };
}

/** The downloadable template: header + two example rows (one order with two products). */
export function templateRows(): string[][] {
  const header = IMPORT_COLUMNS.map((c) => c.label);
  const ex1 = IMPORT_COLUMNS.map((c) => c.example as string);
  const ex2 = IMPORT_COLUMNS.map((c) => (c.key === "sku" ? "NUT-VITD-60" : c.key === "product_name" ? "Vitamin D3 2000 IU (60)" : c.key === "batch_no" ? "B2610-012" : c.key === "qty" ? "1" : (c.example as string)));
  return [header, ex1, ex2];
}
