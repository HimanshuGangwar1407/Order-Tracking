import type { Column, Table } from "@/server/exports/formats";
import { ADDRESS_LABEL, addressQuality, compareAddresses, type AddressCheck } from "./address";
import { courierTable, FORMULAS, orderMoney, periodKey, periodKeys, periodLabel, productTable, STATUS_LABEL, totals, type Grain, type OrderUnit, type Range, type Totals } from "./model";

/**
 * Tables shared by the Analytics page and its Excel / CSV exports (same numbers in both).
 * Delivery and selling only: no product cost or product margin anywhere.
 */
export const ANALYTICS_VIEWS = ["summary", "trend", "products", "product_returns", "couriers", "orders"] as const;
export type AnalyticsView = (typeof ANALYTICS_VIEWS)[number];
export const WORKBOOK_VIEWS: AnalyticsView[] = ["summary", "trend", "products", "product_returns", "couriers", "orders"];

type Row = Record<string, unknown>;
const col = (key: string, label: string, opts: Partial<Column<Row>> = {}): Column<Row> => ({ key, label, value: (r) => r[key] as string | number | null, ...opts });
const num = (key: string, label: string) => col(key, label, { numeric: true });

/** Address check of one order: Shopify vs courier (website), or address quality (direct). */
export function addressCheck(u: OrderUnit, directory: Map<string, { city: string | null; state: string | null }> = new Map()): AddressCheck {
  if (u.channel === "WEBSITE") {
    if (!u.shipments.length || !u.address.shopify) return { status: "NONE", score: null, fields: [], problems: [] };
    return compareAddresses(u.address.shopify, u.address.courier ?? { name: null, phone: null, line: null, city: null, state: null, pin: null });
  }
  const c = u.address.courier!;
  return addressQuality(c, c.pin ? directory.get(c.pin) : null);
}

export interface TableOpts {
  range: Range;
  grain: Grain;
  costsByOrderDate: boolean;
  subtitle: string;
  address: (u: OrderUnit) => AddressCheck;
}

const PCT_KEYS = new Set(["cost_pct", "roi", "return_pct", "delivered_pct", "rto_pct"]);
const INT_KEYS = new Set(["orders", "units_sold", "units_fulfilled", "units_delivered", "units_returned", "shipments", "delivered", "rto", "customer_returns", "estimated"]);
/** How a column's numbers are shown on the page. */
export function columnFormat(key: string): "inr" | "pct" | "int" {
  return PCT_KEYS.has(key) ? "pct" : INT_KEYS.has(key) ? "int" : "inr";
}

/** The summary lines (cards) as label → value → formula. */
export function summaryLines(t: Totals): { metric: string; value: number | null; how: string }[] {
  const l = (metric: string, value: number | null, how = "") => ({ metric, value, how });
  return [
    l("Total orders", t.orders, FORMULAS.orders),
    l("Gross sales (₹)", t.grossSales, FORMULAS.grossSales),
    l("Discounts (₹)", t.discounts, FORMULAS.discounts),
    l("Net sales (₹)", t.netSales, FORMULAS.netSales),
    l("Shipping charged to customers (₹)", t.shippingCharged, FORMULAS.shippingCharged),
    l("Fulfilled orders", t.fulfilledOrders, FORMULAS.fulfilled),
    l("Fulfilled value (₹)", t.fulfilledValue, FORMULAS.fulfilled),
    l("Delivered orders", t.delivered, FORMULAS.delivered),
    l("In transit", t.inTransit, FORMULAS.inTransit),
    l("Cancelled orders", t.cancelled, FORMULAS.cancelled),
    l("Cancelled value (₹)", t.cancelledValue, FORMULAS.cancelled),
    l("Refunds (₹)", t.refunds, FORMULAS.refunds),
    l("Forward freight (₹)", t.freight, FORMULAS.freight),
    l("COD charges (₹)", t.codCharges, FORMULAS.codCharges),
    l("Other charges (₹)", t.otherCharges, FORMULAS.otherCharges),
    l("GST on forward charges (₹)", t.forwardGst, FORMULAS.forwardGst),
    l("Total forward delivery cost (₹)", t.forwardCost, FORMULAS.forwardCost),
    l("Delivery cost % of net sales", t.deliveryCostPct, FORMULAS.deliveryCostPct),
    l("Returned orders", t.returnedOrders, FORMULAS.returnedOrders),
    l("of which RTO", t.rtoOrders),
    l("of which customer returns", t.customerReturns),
    l("Returned units", t.returnedUnits, FORMULAS.returnedUnits),
    l("Returned product value (₹)", t.returnedValue, FORMULAS.returnedValue),
    l("RTO charges incl. GST (₹)", t.rtoCharges, FORMULAS.rtoCharges),
    l("Reverse pickup charges incl. GST (₹)", t.reverseCharges, FORMULAS.reverseCharges),
    l("Total return delivery charges (₹)", t.returnCharges, FORMULAS.returnCharges),
    l("Forward freight lost on RTO (₹)", t.forwardLostOnRto, FORMULAS.forwardLostOnRto),
    l("Return % (orders)", t.returnPctOrders, FORMULAS.returnPctOrders),
    l("Return % (value)", t.returnPctValue, FORMULAS.returnPctValue),
    l("RTO value not received (₹)", t.rtoValueNotReceived),
    l("Gateway + Shopify fees incl. GST (₹)", t.fees, FORMULAS.fees),
    l("Net realisation (₹)", t.netRealisation, FORMULAS.netRealisation),
    l("Delivery ROI %", t.roiPct, FORMULAS.roiPct),
    l("Cost per order (₹)", t.costPerOrder, FORMULAS.costPerOrder),
    l("Cost per delivered order (₹)", t.costPerDelivered, FORMULAS.costPerDelivered),
    l("Shipments with estimated charges", t.estimatedShipments),
    l("Shipments with no charges yet", t.noChargeShipments),
  ];
}

/** One view as a table. `units` = orders after the filters. */
export function analyticsTable(view: AnalyticsView, units: OrderUnit[], opts: TableOpts): Table<Row> {
  const { range, subtitle } = opts;
  switch (view) {
    case "summary":
      return { title: "Summary", subtitle, rows: summaryLines(totals(units, range, opts.costsByOrderDate)), columns: [col("metric", "Metric", { width: 2 }), num("value", "Value"), col("how", "How it's calculated / source", { width: 4 })] };
    case "trend": {
      const rows = periodKeys(range, opts.grain).map((k) => {
        const r = { from: k < range.from ? range.from : k, to: periodEnd(k, opts.grain, range) };
        const t = totals(units, r, opts.costsByOrderDate);
        return { key: k, name: periodLabel(k, opts.grain), orders: t.orders, net_sales: t.netSales, forward_cost: t.forwardCost, return_charges: t.returnCharges, cost_pct: t.deliveryCostPct, net: t.netRealisation, roi: t.roiPct };
      });
      return { title: "Sales vs delivery cost", subtitle, rows, columns: [col("name", opts.grain === "day" ? "Day" : opts.grain === "week" ? "Week" : "Month", { width: 1.4 }), num("orders", "Orders"), num("net_sales", "Net sales (₹)"), num("forward_cost", "Forward delivery cost (₹)"), num("return_charges", "Return charges (₹)"), num("cost_pct", "Delivery cost %"), num("net", "Net realisation (₹)"), num("roi", "Delivery ROI %")] };
    }
    case "products":
      return {
        title: "Product sales",
        subtitle,
        rows: productTable(units, range).map((p) => ({ key: p.key, name: p.title, sku: p.sku ?? (p.unmapped ? "not mapped" : ""), units_sold: p.unitsSold, units_fulfilled: p.unitsFulfilled, units_delivered: p.unitsDelivered, units_returned: p.unitsReturned, gross: p.grossValue, net: p.netValue })),
        columns: [col("name", "Product", { width: 2 }), col("sku", "SKU"), num("units_sold", "Units sold"), num("units_fulfilled", "Units fulfilled"), num("units_delivered", "Units delivered"), num("units_returned", "Units returned"), num("gross", "Gross value (₹)"), num("net", "Net value (₹)")],
      };
    case "product_returns":
      return {
        title: "Returns by product",
        subtitle,
        rows: productTable(units, range)
          .filter((p) => p.unitsReturned > 0)
          .sort((a, b) => b.returnedValue - a.returnedValue)
          .map((p) => ({ key: p.key, name: p.title, units_returned: p.unitsReturned, returned_value: p.returnedValue, return_pct: p.returnPct, reason: p.mainReason })),
        columns: [col("name", "Product", { width: 2 }), num("units_returned", "Units returned"), num("returned_value", "Value returned (₹)"), num("return_pct", "Return % (units)"), col("reason", "Main reason", { width: 1.4 })],
      };
    case "couriers":
      return {
        title: "By courier",
        subtitle,
        rows: courierTable(units, range).map((c) => ({ key: c.carrier, name: c.carrier, shipments: c.shipments, delivered_pct: c.deliveredPct, rto_pct: c.rtoPct, forward_cost: c.forwardCost, cost_per_shipment: c.costPerShipment, cost_per_kg: c.costPerKg, rto_charges: c.rtoCharges, reverse_charges: c.reverseCharges, lost: c.forwardLostOnRto, customer_returns: c.customerReturns, estimated: c.estimated })),
        columns: [col("name", "Courier (carried by)", { width: 1.4 }), num("shipments", "Shipments"), num("delivered_pct", "Delivered %"), num("rto_pct", "RTO %"), num("forward_cost", "Forward cost (₹)"), num("cost_per_shipment", "Cost / shipment (₹)"), num("cost_per_kg", "Cost / kg (₹)"), num("rto_charges", "RTO charges (₹)"), num("lost", "Forward lost on RTO (₹)"), num("customer_returns", "Customer returns"), num("reverse_charges", "Reverse pickup (₹)"), num("estimated", "Estimated")],
      };
    case "orders":
      return { title: "Orders", subtitle, rows: units.map((u) => orderRecord(u, opts)), columns: ORDER_COLUMNS };
  }
}

function periodEnd(key: string, grain: Grain, range: Range): string {
  const start = Date.parse(`${key}T00:00:00Z`);
  const d = new Date(start);
  const end = grain === "day" ? start : grain === "week" ? start + 6 * 86_400_000 : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);
  const iso = new Date(end).toISOString().slice(0, 10);
  return iso > range.to ? range.to : iso;
}
export { periodKey };

/** One order with every column (page and exports). */
export function orderRecord(u: OrderUnit, opts: Pick<TableOpts, "range" | "costsByOrderDate" | "address">): Row {
  const m = orderMoney(u, opts.range, opts.costsByOrderDate);
  const a = opts.address(u);
  const basis = !u.shipments.length ? "No courier shipment" : m.noCharges ? "No charges yet" : m.estimated ? "Estimated" : u.shipments.every((s) => s.basis === "ACTUAL") ? "Courier billed" : "Quoted at booking";
  return {
    key: u.key,
    order: u.orderNo,
    channel: u.channel === "WEBSITE" ? "Website" : "Direct / Phone",
    date: u.day,
    customer: u.customer,
    state: u.state,
    payment: u.paymentType === "COD" ? "COD" : "Prepaid",
    status: STATUS_LABEL[u.status],
    address: ADDRESS_LABEL[a.status],
    address_status: a.status,
    match: u.matchStatus === "PROBABLE" ? "Probable" : "",
    couriers: [...new Set(u.shipments.map((s) => s.carrier))].join(", ") || u.fulfillmentCarriers.join(", "),
    awbs: u.shipments.map((s) => s.awb).filter(Boolean).join(", "),
    gross: m.gross,
    discounts: m.discounts,
    net_sales: m.netSales,
    shipping: m.shipping,
    refunds: m.refunds,
    not_received: m.notReceived,
    freight: m.freight,
    cod: m.codCharge,
    other: m.other,
    forward_gst: m.forwardGst,
    forward_cost: m.forwardCost,
    rto_charges: m.rtoCharges,
    reverse_charges: m.reverseCharges,
    fees: m.fees,
    charges: m.charges,
    net: m.net,
    roi: m.roi,
    basis,
  };
}

export const ORDER_COLUMNS: Column<Row>[] = [
  col("order", "Order"),
  col("channel", "Channel"),
  col("date", "Order date"),
  col("customer", "Customer", { width: 1.4 }),
  col("state", "State"),
  col("payment", "Payment"),
  col("status", "Status"),
  col("address", "Address"),
  col("couriers", "Courier"),
  col("awbs", "AWB"),
  num("gross", "Gross sales (₹)"),
  num("discounts", "Discounts (₹)"),
  num("net_sales", "Net sales (₹)"),
  num("shipping", "Shipping charged (₹)"),
  num("refunds", "Refunds (₹)"),
  num("not_received", "RTO value not received (₹)"),
  num("freight", "Forward freight (₹)"),
  num("cod", "COD charges (₹)"),
  num("other", "Other charges (₹)"),
  num("forward_gst", "GST on forward charges (₹)"),
  num("forward_cost", "Forward delivery cost (₹)"),
  num("rto_charges", "RTO charges incl. GST (₹)"),
  num("reverse_charges", "Reverse pickup incl. GST (₹)"),
  num("fees", "Gateway / Shopify fees incl. GST (₹)"),
  num("charges", "Total charges (₹)"),
  num("net", "Net realisation (₹)"),
  num("roi", "Delivery ROI %"),
  col("basis", "Charges"),
];
