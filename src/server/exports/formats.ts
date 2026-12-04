import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

/**
 * Table exports in CSV, Excel (.xlsx) and PDF. Every export in the app (shipments, product trace,
 * reports) builds a `Table` and calls `renderTable`.
 */
export interface Column<T> {
  key: string;
  label: string;
  value: (row: T) => string | number | null | undefined;
  /** Relative width for PDF (default 1) and Excel column width hint. */
  width?: number;
  numeric?: boolean;
}

export interface Table<T> {
  title: string;
  subtitle?: string;
  columns: Column<T>[];
  rows: T[];
}

export type ExportFormat = "csv" | "xlsx" | "pdf";
export const EXPORT_FORMATS: ExportFormat[] = ["csv", "xlsx", "pdf"];

export const CONTENT_TYPES: Record<ExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

export function isExportFormat(v: unknown): v is ExportFormat {
  return v === "csv" || v === "xlsx" || v === "pdf";
}

/** RFC 4180 CSV with a BOM so Excel opens UTF-8 (₹, names) correctly. Guards formula injection. */
export function toCsv<T>(table: Table<T>): string {
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [table.columns.map((c) => esc(c.label)).join(",")];
  for (const row of table.rows) lines.push(table.columns.map((c) => esc(c.value(row))).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

export async function toXlsx<T>(table: Table<T>): Promise<Uint8Array> {
  return toXlsxWorkbook([table]);
}

/** Several tables in one workbook, one sheet each (sheet names made unique, max 31 characters). */
export async function toXlsxWorkbook<T>(tables: Table<T>[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Order Tracking";
  wb.created = new Date();
  const used = new Set<string>();
  for (const table of tables) {
    let name = table.title.slice(0, 31).replace(/[[\]*?/\\:]/g, " ");
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${table.title.slice(0, 27).replace(/[[\]*?/\\:]/g, " ")} (${i})`;
    used.add(name.toLowerCase());
    addSheet(wb, name, table);
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function addSheet<T>(wb: ExcelJS.Workbook, name: string, table: Table<T>) {
  const ws = wb.addWorksheet(name);
  ws.columns = table.columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(10, Math.min(60, (c.width ?? 1) * 16)) }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  for (const row of table.rows) {
    const values: Record<string, unknown> = {};
    for (const c of table.columns) {
      const v = c.value(row);
      values[c.key] = c.numeric && v !== null && v !== undefined && v !== "" ? Number(v) : (v ?? "");
    }
    ws.addRow(values);
  }
  if (table.rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: table.columns.length } };
}

// PDF uses the standard Helvetica font (WinAnsi): replace characters it can't draw.
function pdfSafe(s: string): string {
  return s
    .replace(/₹/g, "Rs.")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[→]/g, "->")
    .replace(/·/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

function fit(text: string, font: PDFFont, size: number, width: number): string {
  let t = pdfSafe(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

/** Landscape A4 table with a header on every page and page numbers. */
export async function toPdf<T>(table: Table<T>): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 842;
  const Hh = 595;
  const M = 32;
  const size = 8;
  const rowH = 14;
  const total = table.columns.reduce((n, c) => n + (c.width ?? 1), 0);
  const widths = table.columns.map((c) => ((W - 2 * M) * (c.width ?? 1)) / total);
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  const newPage = () => {
    page = doc.addPage([W, Hh]);
    pages.push(page);
    y = Hh - M;
    if (pages.length === 1) {
      page.drawText(pdfSafe(table.title), { x: M, y: y - 4, size: 14, font: bold, color: rgb(0.1, 0.1, 0.15) });
      y -= 20;
      if (table.subtitle) {
        page.drawText(pdfSafe(table.subtitle), { x: M, y, size: 9, font, color: rgb(0.4, 0.4, 0.45) });
        y -= 16;
      }
    }
    page.drawRectangle({ x: M, y: y - rowH + 4, width: W - 2 * M, height: rowH, color: rgb(0.95, 0.96, 0.98) });
    let x = M;
    table.columns.forEach((c, i) => {
      page.drawText(fit(c.label, bold, size, widths[i]! - 6), { x: x + 3, y: y - 6, size, font: bold });
      x += widths[i]!;
    });
    y -= rowH;
  };

  newPage();
  if (table.rows.length === 0) page.drawText("No rows.", { x: M + 3, y: y - 8, size: 9, font, color: rgb(0.4, 0.4, 0.45) });
  for (const row of table.rows) {
    if (y < M + rowH) newPage();
    let x = M;
    table.columns.forEach((c, i) => {
      const v = c.value(row);
      const text = fit(v === null || v === undefined ? "" : String(v), font, size, widths[i]! - 6);
      const tx = c.numeric ? x + widths[i]! - 3 - font.widthOfTextAtSize(text, size) : x + 3;
      page.drawText(text, { x: tx, y: y - 6, size, font, color: rgb(0.15, 0.15, 0.2) });
      x += widths[i]!;
    });
    page.drawLine({ start: { x: M, y: y - rowH + 4 }, end: { x: W - M, y: y - rowH + 4 }, thickness: 0.3, color: rgb(0.88, 0.89, 0.92) });
    y -= rowH;
  }
  pages.forEach((p, i) => {
    const label = `Page ${i + 1} of ${pages.length} - generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`;
    p.drawText(label, { x: M, y: 16, size: 7, font, color: rgb(0.5, 0.5, 0.55) });
  });
  return doc.save();
}

export async function renderTable<T>(table: Table<T>, format: ExportFormat): Promise<Uint8Array | string> {
  if (format === "csv") return toCsv(table);
  if (format === "xlsx") return toXlsx(table);
  return toPdf(table);
}

export function exportFilename(base: string, format: ExportFormat, now = new Date()): string {
  return `${base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${now.toISOString().slice(0, 10)}.${format}`;
}

/** A download Response for a route handler. */
export async function downloadResponse<T>(table: Table<T>, format: ExportFormat, base: string): Promise<Response> {
  const body = await renderTable(table, format);
  return new Response(typeof body === "string" ? body : Buffer.from(body), {
    headers: {
      "content-type": CONTENT_TYPES[format],
      "content-disposition": `attachment; filename="${exportFilename(base, format)}"`,
      "cache-control": "no-store",
    },
  });
}
