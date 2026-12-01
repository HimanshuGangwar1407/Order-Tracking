import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { A4, composeLabels, LABEL_4X6 } from "./compose";
import { shippingLabelPdf } from "./label-pdf";

const label = (awb: string) =>
  shippingLabelPdf({ companyName: "Acme", companyAddress: null, companyPhone: null, courierName: "Ekart", awb, orderNo: "O1", invoiceNo: null, shipTo: { name: "Asha", phone: null, lines: ["12 MG Road", "Delhi, 110001"] }, paymentType: "PREPAID", codAmount: null, currency: "INR", weightKg: 1, items: [{ sku: "S", qty: 1 }], date: "2026-12-01" });

describe("label layout", () => {
  it("4x6: one label per thermal page; A4: four per sheet", async () => {
    const files = await Promise.all(["A1", "A2", "A3", "A4", "A5"].map(async (a) => ({ data: await label(a), contentType: "application/pdf" })));
    const thermal = await PDFDocument.load(await composeLabels(files, "4x6"));
    expect(thermal.getPageCount()).toBe(5);
    expect(thermal.getPage(0).getSize()).toEqual({ width: LABEL_4X6[0], height: LABEL_4X6[1] });
    const a4 = await PDFDocument.load(await composeLabels(files, "a4"));
    expect(a4.getPageCount()).toBe(2);
    expect(a4.getPage(0).getSize().width).toBeCloseTo(A4[0]);
  });
});
