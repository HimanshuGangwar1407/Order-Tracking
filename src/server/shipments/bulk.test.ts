import { describe, expect, it } from "vitest";
import { buildRow, findCourier, parseBulkShipments, splitTable, type CourierOption } from "./bulk";

const COURIERS: CourierOption[] = [
  { id: "11111111-1111-4111-8111-111111111111", code: "delhivery", name: "Delhivery" },
  { id: "22222222-2222-4222-8222-222222222222", code: "ekart", name: "Ekart" },
  { id: "33333333-3333-4333-8333-333333333333", code: "shipway", name: "Shipway" },
];
const [DL, EK, SW] = COURIERS as [CourierOption, CourierOption, CourierOption];

describe("splitTable", () => {
  it("reads tab-separated rows pasted from Excel / Google Sheets", () => {
    expect(splitTable("AWB\tCourier\r\n123\tEkart\r\n")).toEqual([["AWB", "Courier"], ["123", "Ekart"]]);
  });

  it("reads CSV with quotes, commas and line breaks inside quotes, and a BOM", () => {
    expect(splitTable('﻿AWB,Address\n"123","Flat 4, ""Rose"" Villa\nMG Road"\n')).toEqual([
      ["AWB", "Address"],
      ["123", 'Flat 4, "Rose" Villa\nMG Road'],
    ]);
  });

  it("reads semicolon CSV (Excel in some locales) and skips blank lines", () => {
    expect(splitTable("AWB;City\n\n123;Pune\n")).toEqual([["AWB", "City"], ["123", "Pune"]]);
  });
});

describe("findCourier", () => {
  it("matches code or name, and a single courier named inside longer text", () => {
    expect(findCourier("DELHIVERY", COURIERS)).toBe(DL);
    expect(findCourier("Ekart Logistics", COURIERS)).toBe(EK);
  });

  it("never guesses between two couriers", () => {
    expect(findCourier("Shipway Delhivery (0.5kg)", COURIERS)).toBeNull();
    expect(findCourier("Blue Dart", COURIERS)).toBeNull();
  });
});

describe("parseBulkShipments", () => {
  it("recognises common export column names", () => {
    const text = "Waybill\tCourier Name\tOrder ID\tConsignee Name\tDestination\tPin Code\n1234567890123\tDelhivery\tORD-1\tRavi\tPune\t411001";
    const result = parseBulkShipments(text, COURIERS, null);
    expect(result.problems).toEqual([]);
    expect(result.columns).toMatchObject({ awb: "Waybill", courier: "Courier Name", orderNo: "Order ID" });
    expect(result.rows).toEqual([
      expect.objectContaining({ line: 2, awb: "1234567890123", courierId: DL.id, orderNo: "ORD-1", name: "Ravi", city: "Pune", pincode: "411001", errors: [] }),
    ]);
  });

  it("accepts a bare list of tracking IDs with a default courier; order no. falls back to the AWB", () => {
    const result = parseBulkShipments("FMPC1234567890\nFMPC1234567891\n", COURIERS, EK.id);
    expect(result.rows.map((r) => [r.line, r.awb, r.courierId, r.orderNo, r.errors])).toEqual([
      [1, "FMPC1234567890", EK.id, "FMPC1234567890", []],
      [2, "FMPC1234567891", EK.id, "FMPC1234567891", []],
    ]);
  });

  it("marks problems per row: no courier, unknown courier, bad pincode, Excel-mangled AWB, duplicates", () => {
    const text = [
      "AWB,Courier,Pincode",
      "1111111111,,",
      "2222222222,Blue Dart,",
      "3333333333,Shipway,12345",
      "1.23457E+13,Ekart,",
      "4444444444,Ekart,",
      "4444444444,Ekart,",
    ].join("\n");
    const rows = parseBulkShipments(text, COURIERS, null).rows;
    expect(rows[0]!.errors[0]).toMatch(/no courier/);
    expect(rows[1]!.errors[0]).toMatch(/unknown courier "Blue Dart"/);
    expect(rows[2]!.errors[0]).toMatch(/6 digits/);
    expect(rows[2]!.courierId).toBe(SW.id);
    expect(rows[3]!.errors[0]).toMatch(/Excel/);
    expect(rows[4]!.errors).toEqual([]);
    expect(rows[5]!.errors[0]).toMatch(/same tracking ID as line 6/);
  });

  it("explains a missing tracking ID column", () => {
    const result = parseBulkShipments("Name,City\nRavi,Pune", COURIERS, null);
    expect(result.rows).toEqual([]);
    expect(result.problems[0]).toMatch(/No tracking ID column/);
  });

  it("caps one import at 500 rows", () => {
    const text = ["AWB", ...Array.from({ length: 501 }, (_, i) => `AWB${100000 + i}`)].join("\n");
    const result = parseBulkShipments(text, COURIERS, DL.id);
    expect(result.rows).toHaveLength(500);
    expect(result.problems[0]).toMatch(/first 500 rows/);
  });
});

describe("buildRow (single add form)", () => {
  it("cleans spaces in the AWB and validates it", () => {
    expect(buildRow({ awb: " 1234 5678 90 " }, COURIERS, DL, 1)).toMatchObject({ awb: "1234567890", courierId: DL.id, errors: [] });
    expect(buildRow({ awb: "12/34" }, COURIERS, DL, 1).errors[0]).toMatch(/letters, digits/);
    expect(buildRow({ awb: "" }, COURIERS, DL, 1).errors[0]).toMatch(/missing/);
  });
});
