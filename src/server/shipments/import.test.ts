import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseImport, readSpreadsheet, templateRows } from "./import";

const COURIERS = [
  { id: "11111111-1111-4111-8111-111111111111", name: "Delhivery", code: "delhivery" },
  { id: "22222222-2222-4222-8222-222222222222", name: "Ekart", code: "ekart" },
];

describe("parseImport", () => {
  it("accepts the template and groups product lines into one shipment", () => {
    const { shipments, problems } = parseImport(templateRows(), COURIERS);
    expect(problems).toEqual([]);
    expect(shipments).toHaveLength(1);
    const s = shipments[0]!;
    expect(s.errors).toEqual([]);
    expect(s.lines).toEqual([2, 3]);
    expect(s.input?.items.map((i) => [i.sku, i.batch_no, i.qty])).toEqual([
      ["NUT-MULTI-60", "B2611-034", 2],
      ["NUT-VITD-60", "B2610-012", 1],
    ]);
    expect(s.input).toMatchObject({ mode: "track", awb: "1490012345678", courier_id: COURIERS[0]!.id, postal_code: "411001", country: "IN", payment_type: "PREPAID" });
  });

  it("recognises other header spellings and saves rows without an AWB as drafts", () => {
    const table = [
      ["Order ID", "Carrier", "Consignee Name", "Shipping Address", "City", "Pincode", "Payment Mode", "Value"],
      ["A-1", "ekart", "Meera Nair", "7 Lake View", "Kochi", "682011", "COD", "799"],
    ];
    const [s] = parseImport(table, COURIERS).shipments;
    expect(s!.errors).toEqual([]);
    expect(s!.input).toMatchObject({ mode: "draft", awb: null, courier_id: COURIERS[1]!.id, payment_type: "COD", cod_amount: 799 });
  });

  it("reports errors per shipment with their line numbers", () => {
    const header = templateRows()[0]!;
    const row = (over: Record<string, string>) => header.map((h) => over[h] ?? "");
    const table = [
      header,
      row({ "Order No": "X1", Courier: "Blue Dart", "Customer Name": "A", Address: "B", City: "C", "PIN Code": "12345" }),
      row({ "Order No": "X2", Courier: "Delhivery", AWB: "1.49E+12", "Customer Name": "A", Address: "B", City: "C", "PIN Code": "411001" }),
      row({ "Order No": "X3", Courier: "Delhivery", AWB: "AWB0001", "Customer Name": "A", Address: "B", City: "C", "PIN Code": "411001", Payment: "COD" }),
      row({ "Order No": "X4", Courier: "Delhivery", AWB: "AWB0001", "Customer Name": "A", Address: "B", City: "C", "PIN Code": "411001" }),
    ];
    const { shipments } = parseImport(table, COURIERS);
    expect(shipments[0]!.errors.join(" ")).toMatch(/Unknown courier "Blue Dart".*6 digits/);
    expect(shipments[1]!.errors.join(" ")).toMatch(/Excel/);
    expect(shipments[2]!.errors.join(" ")).toMatch(/COD amount/); // COD needs an amount (or a declared value)
    expect(shipments[3]!.errors.join(" ")).toMatch(/Same AWB as line 4/);
  });

  it("names the missing required columns", () => {
    const { problems } = parseImport([["Order No", "AWB"], ["1", "2"]], COURIERS);
    expect(problems[0]).toMatch(/Missing columns: Courier, Customer Name, Address, City, PIN Code/);
  });
});

describe("readSpreadsheet", () => {
  it("reads .xlsx files, keeping long AWBs as text", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Shipments");
    for (const r of templateRows()) ws.addRow(r);
    ws.getCell("D2").value = 1490012345678; // numeric AWB cell
    const table = await readSpreadsheet("upload.xlsx", (await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(table[0]![0]).toBe("Order No");
    expect(table[1]![3]).toBe("1490012345678");
  });

  it("refuses old .xls files with a clear message", async () => {
    await expect(readSpreadsheet("old.xls", new ArrayBuffer(4))).rejects.toThrow(/\.xlsx or CSV/);
  });
});
