import ExcelJS from "exceljs";
import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/server/auth/session";
import { toCsv } from "@/server/exports/formats";
import { IMPORT_COLUMNS, templateRows } from "@/server/shipments/import";

/** GET /api/templates/shipments?format=xlsx|csv: the import template with two example rows. */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user === "inactive") return Response.json({ error: "sign in required" }, { status: 401 });
  const format = request.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  const [header, ...examples] = templateRows();

  if (format === "csv") {
    const csv = toCsv({ title: "Shipments", columns: header!.map((label, i) => ({ key: String(i), label, value: (r: string[]) => r[i] })), rows: examples });
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="shipments-import-template.csv"' } });
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Shipments");
  ws.columns = IMPORT_COLUMNS.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, c.label.length + 4), style: { numFmt: "@" } }));
  ws.getRow(1).font = { bold: true };
  IMPORT_COLUMNS.forEach((c, i) => {
    const cell = ws.getRow(1).getCell(i + 1);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: c.required ? "FFEDE9FE" : "FFF1F5F9" } };
    if (c.help) cell.note = c.help;
  });
  for (const row of examples) ws.addRow(row);
  ws.views = [{ state: "frozen", ySplit: 1 }];

  const help = wb.addWorksheet("How to fill this in");
  help.columns = [{ header: "Column", key: "c", width: 18 }, { header: "Required", key: "r", width: 10 }, { header: "Notes", key: "n", width: 70 }];
  help.getRow(1).font = { bold: true };
  for (const c of IMPORT_COLUMNS) help.addRow({ c: c.label, r: c.required ? "Yes" : "", n: c.help });
  help.addRow({});
  help.addRow({ c: "Tip", n: "One row per product. Rows with the same Order No and Courier become one shipment with several products." });
  help.addRow({ c: "Tip", n: "Keep the AWB column formatted as Text so Excel doesn't turn long numbers into 1.23E+13." });

  const buf = await wb.xlsx.writeBuffer();
  return new Response(Buffer.from(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": 'attachment; filename="shipments-import-template.xlsx"',
    },
  });
}
