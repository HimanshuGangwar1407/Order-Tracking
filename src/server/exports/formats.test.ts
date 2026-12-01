import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { exportFilename, toCsv, toPdf, toXlsx, type Table } from "./formats";

const table: Table<{ awb: string; name: string; amount: number }> = {
  title: "Shipments",
  subtitle: "Test export",
  columns: [
    { key: "awb", label: "AWB", value: (r) => r.awb },
    { key: "name", label: "Customer", value: (r) => r.name, width: 2 },
    { key: "amount", label: "Amount (₹)", value: (r) => r.amount, numeric: true },
  ],
  rows: [
    { awb: "1490012345678", name: 'Ravi "RK" Kumar, Pune', amount: 1299.5 },
    { awb: "FMPC0000000001", name: "=HYPERLINK(evil)", amount: -5 },
  ],
};

describe("exports", () => {
  it("writes CSV with BOM, quoting and formula-injection guard", () => {
    const csv = toCsv(table);
    expect(csv.startsWith("﻿AWB,Customer,Amount (₹)\r\n")).toBe(true);
    expect(csv).toContain('"Ravi ""RK"" Kumar, Pune"');
    expect(csv).toContain("'=HYPERLINK(evil)");
    expect(csv).toContain(",-5\r\n"); // plain negative numbers are left alone
  });

  it("writes a readable xlsx with numeric cells", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await toXlsx(table)) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(ws.getRow(1).values).toEqual([undefined, "AWB", "Customer", "Amount (₹)"]);
    expect(ws.getRow(2).getCell(3).value).toBe(1299.5);
    expect(ws.rowCount).toBe(3);
  });

  it("writes a PDF (handles ₹ and long tables over several pages)", async () => {
    const many = { ...table, rows: Array.from({ length: 120 }, (_, i) => ({ awb: `AWB${i}`, name: `Name ${i} ₹`, amount: i })) };
    const bytes = await toPdf(many);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(2);
  });

  it("names files with the date", () => {
    expect(exportFilename("Product trace: B2611-034", "xlsx", new Date("2026-11-30T10:00:00Z"))).toBe("product-trace-b2611-034-2026-11-30.xlsx");
  });
});
