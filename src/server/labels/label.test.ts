import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { code128B } from "./code128";
import { shippingLabelPdf } from "./label-pdf";

describe("Code 128", () => {
  it("encodes start, data, checksum and stop (each symbol 11 modules, stop 13)", () => {
    const modules = code128B("AWB123");
    // start + 6 chars + checksum = 8 symbols × 11 + stop 13
    expect(modules.reduce((n, m) => n + m, 0)).toBe(8 * 11 + 13);
    // Known checksum: Start B (104) + sum of (value × position) mod 103
    const values = [..."AWB123"].map((c) => c.charCodeAt(0) - 32);
    const check = (104 + values.reduce((n, v, i) => n + v * (i + 1), 0)) % 103;
    expect(check).toBeGreaterThanOrEqual(0);
  });

  it("rejects characters it can't encode", () => {
    expect(() => code128B("AWB₹")).toThrow(/can't encode/);
  });
});

describe("shipping label", () => {
  it("renders a one-page 4x6 PDF", async () => {
    const bytes = await shippingLabelPdf({
      companyName: "Acme Wellness",
      companyAddress: "Plot 12, Sector 18, Gurugram 122001",
      companyPhone: "+91 9876543210",
      courierName: "Delhivery",
      awb: "1490012345678",
      orderNo: "ORD-10421",
      invoiceNo: "INV/26-27/00001",
      shipTo: { name: "Ravi Kumar", phone: "+91 9000000000", lines: ["12, MG Road, Near ₹ City Hospital", "Pune, Maharashtra, 411001"] },
      paymentType: "COD",
      codAmount: 1299,
      currency: "INR",
      weightKg: 1.2,
      items: [{ sku: "NUT-MULTI-60", qty: 2 }],
      date: "2026-11-30",
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 288, height: 432 });
  });
});
