import { describe, expect, it } from "vitest";
import { delhiveryConsignee } from "../adapter";

// Field names as seen in a live packages/json response (2026-12-04); values made up.
describe("Delhivery tracking: consignee and order details", () => {
  it("reads the consignee, invoice / COD amount, order type and the seller's reference", () => {
    const c = delhiveryConsignee({
      AWB: "59807310004163",
      Consignee: { Name: "Asha Rao", Address1: "12 MG Road", Address2: "", Address3: "Near Metro", City: "Fazilka", State: "Punjab", PinCode: 152123, Telephone1: "9876543210", Telephone2: "" },
      InvoiceAmount: 4339,
      CODAmount: 4339,
      OrderType: "COD",
      ReferenceNo: "#1570",
    });
    expect(c).toEqual({ name: "Asha Rao", city: "Fazilka", phone: "9876543210", address: "12 MG Road, Near Metro", state: "Punjab", postalCode: "152123", orderRef: "#1570", invoiceValue: 4339, codAmount: 4339, paymentType: "COD" });
  });

  it("prepaid, and anything missing stays empty", () => {
    expect(delhiveryConsignee({ OrderType: "Pre-paid" })).toEqual({ name: null, city: null, phone: null, address: null, state: null, postalCode: null, orderRef: null, invoiceValue: null, codAmount: null, paymentType: "PREPAID" });
  });
});
