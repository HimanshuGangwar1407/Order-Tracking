import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: vi.fn() }));

import { groupTrace, type TraceRow } from "./trace";

const row = (over: Partial<TraceRow>): TraceRow => ({
  shipmentId: "s1", sku: "NUT-1", product: "Multi", batch: "B1", qty: 2, orderNo: "O1", invoiceNo: null, awb: "A1",
  date: "2026-11-01T00:00:00Z", deliveredAt: null, customer: "Ravi", company: null, phone: null, city: "Pune", state: "MH", country: "IN", courier: "Ekart", status: "DELIVERED",
  ...over,
});

describe("groupTrace", () => {
  it("sums units and counts shipments/customers per SKU + batch", () => {
    const groups = groupTrace([
      row({}),
      row({ shipmentId: "s2", qty: 5, company: "Sai Distributors", status: "IN_TRANSIT", date: "2026-11-10T00:00:00Z" }),
      row({ shipmentId: "s3", qty: 1, status: "RTO_DELIVERED", date: "2026-10-01T00:00:00Z" }),
      row({ shipmentId: "s4", batch: "B2", qty: 9 }),
    ]);
    expect(groups).toEqual([
      expect.objectContaining({ batch: "B2", qty: 9, shipments: 1 }),
      expect.objectContaining({ batch: "B1", qty: 8, shipments: 3, customers: 2, delivered: 1, inTransit: 1, returned: 1, first: "2026-10-01T00:00:00Z", last: "2026-11-10T00:00:00Z" }),
    ]);
  });
});
