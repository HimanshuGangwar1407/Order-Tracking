import type { Column, Table } from "@/server/exports/formats";
import { BUCKET_LABEL, FORMULAS, groupBy, periodKey, periodLabel, PRICE_BANDS, priceBand, summarise, WEIGHT_SLABS, weightSlab, type Grain, type OrderRow, type Summary } from "./delivery";

/**
 * Delivery & selling-charge tables, shared by the Analytics page and its Excel / CSV exports so
 * both always show the same numbers. No product cost or product margin anywhere.
 */
export const ANALYTICS_VIEWS = ["summary", "trend", "payment", "couriers", "states", "pins", "price_bands", "weight_slabs", "orders"] as const;
export type AnalyticsView = (typeof ANALYTICS_VIEWS)[number];

type Row = Record<string, unknown>;
const col = (key: string, label: string, opts: Partial<Column<Row>> = {}): Column<Row> => ({ key, label, value: (r) => r[key] as string | number | null, ...opts });
const num = (key: string, label: string) => col(key, label, { numeric: true });

/** How a column's numbers are shown on the page. */
const PCT_KEYS = new Set(["delivered_pct", "rto_pct", "cost_pct", "recovery_pct", "roi"]);
const INT_KEYS = new Set(["orders", "delivered", "rto", "returned"]);
const KG_KEYS = new Set(["weight"]);
export function columnFormat(key: string): "inr" | "pct" | "int" | "kg" {
  return PCT_KEYS.has(key) ? "pct" : INT_KEYS.has(key) ? "int" : KG_KEYS.has(key) ? "kg" : "inr";
}

function groupRow(s: Summary): Row {
  return {
    orders: s.orders,
    delivered_pct: s.deliveredPct,
    rto_pct: s.rtoPct,
    sales: s.sales,
    cost: s.totalDeliveryCost,
    cost_per_order: s.costPerOrder,
    cost_per_kg: s.costPerKg,
    cost_pct: s.deliveryCostPct,
    selling_charges: s.totalSellingCharges,
    net: s.netRealisation,
    rto_loss: s.rtoLoss,
    roi: s.roiPct,
  };
}

export interface TableOpts {
  subtitle: string;
  grain: Grain;
}

/** One view as a table. `rows` are the orders after every filter (cancelled ones excluded). */
export function analyticsTable(view: AnalyticsView, rows: OrderRow[], opts: TableOpts): Table<Row> {
  const { subtitle } = opts;
  const groups = (keyOf: (r: OrderRow) => string, labelOf?: (k: string) => string) => groupBy(rows, keyOf, labelOf);
  switch (view) {
    case "summary": {
      const s = summarise(rows);
      const line = (metric: string, value: number | null, how = "") => ({ metric, value, how });
      return {
        title: "Summary",
        subtitle,
        rows: [
          line("Total orders", s.orders, FORMULAS.orders),
          line("Delivered", s.delivered, FORMULAS.delivered),
          line("RTO", s.rto, FORMULAS.rto),
          line("Returned (reverse pickup)", s.returned),
          line("In transit", s.inTransit),
          line("Lost / damaged", s.lost),
          line("Total sales (selling price, ₹)", s.sales, FORMULAS.sales),
          line("Discount (₹)", s.discount),
          line("Shipping charged to customers (₹)", s.shippingCharged),
          line("GST collected (₹)", s.gstCollected),
          line("Final order value (₹)", s.finalOrderValue),
          line("Forward freight (₹)", s.freight),
          line("COD charges (₹)", s.codCharges),
          line("RTO freight (₹)", s.rtoFreight),
          line("Reverse freight (₹)", s.reverseFreight),
          line("Other courier charges (₹)", s.otherCharges),
          line("GST on courier charges (₹)", s.courierGst),
          line("Total delivery cost (₹)", s.totalDeliveryCost, FORMULAS.totalDeliveryCost),
          line("Payment gateway fees (₹)", s.gatewayFees),
          line("Shopify fees (₹)", s.shopifyFees),
          line("GST on gateway / Shopify fees (₹)", s.feesGst),
          line("Total selling charges (₹)", s.totalSellingCharges, FORMULAS.totalSellingCharges),
          line("Net realisation (₹)", s.netRealisation, FORMULAS.netRealisation),
          line("Delivery cost %", s.deliveryCostPct, FORMULAS.deliveryCostPct),
          line("Shipping recovery %", s.shippingRecoveryPct, FORMULAS.shippingRecoveryPct),
          line("Delivery ROI %", s.roiPct, FORMULAS.roiPct),
          line("Avg delivery cost per order (₹)", s.costPerOrder, FORMULAS.costPerOrder),
          line("Avg delivery cost per delivered order (₹)", s.costPerDelivered, FORMULAS.costPerDelivered),
          line("Avg delivery cost per kg (₹)", s.costPerKg, FORMULAS.costPerKg),
          line("RTO loss (₹)", s.rtoLoss, FORMULAS.rtoLoss),
          line("Orders with estimated charges", s.estimatedOrders),
          line("Orders with no courier charges yet", s.noCostOrders),
        ],
        columns: [col("metric", "Metric", { width: 2 }), num("value", "Value"), col("how", "How it's calculated", { width: 4 })],
      };
    }
    case "trend": {
      const g = groups((r) => periodKey(r.day, opts.grain)).sort((a, b) => a.key.localeCompare(b.key));
      return {
        title: "Sales vs delivery cost",
        subtitle,
        rows: g.map((x) => ({ key: x.key, name: periodLabel(x.key, opts.grain), ...groupRow(x.summary) })),
        columns: [col("name", opts.grain === "day" ? "Day" : opts.grain === "week" ? "Week" : "Month", { width: 1.4 }), num("orders", "Orders"), num("sales", "Sales (₹)"), num("cost", "Total delivery cost (₹)"), num("cost_pct", "Delivery cost %"), num("selling_charges", "Total selling charges (₹)"), num("net", "Net realisation (₹)"), num("roi", "Delivery ROI %")],
      };
    }
    case "payment": {
      const g = groups((r) => r.paymentType, (k) => (k === "COD" ? "COD" : "Prepaid")).sort((a, b) => a.key.localeCompare(b.key));
      return {
        title: "COD vs prepaid",
        subtitle,
        rows: g.map((x) => ({ key: x.key, name: x.label, ...groupRow(x.summary), charges_per_order: x.summary.sellingChargesPerOrder })),
        columns: [col("name", "Payment"), num("orders", "Orders"), num("delivered_pct", "Delivered %"), num("rto_pct", "RTO %"), num("cost_per_order", "Delivery cost / order (₹)"), num("charges_per_order", "Selling charges / order (₹)"), num("cost_pct", "Delivery cost %"), num("rto_loss", "RTO loss (₹)"), num("roi", "Delivery ROI %")],
      };
    }
    case "couriers": {
      const g = groups((r) => r.carrier).sort((a, b) => b.summary.orders - a.summary.orders);
      return {
        title: "By courier",
        subtitle,
        rows: g.map((x) => ({ key: x.key, name: x.label, ...groupRow(x.summary) })),
        columns: [col("name", "Courier (carried by)", { width: 1.4 }), num("orders", "Orders"), num("delivered_pct", "Delivered %"), num("rto_pct", "RTO %"), num("cost_per_order", "Avg cost / order (₹)"), num("cost_per_kg", "Cost / kg (₹)"), num("cost", "Total delivery cost (₹)"), num("rto_loss", "RTO loss (₹)"), num("roi", "Delivery ROI %")],
      };
    }
    case "states":
    case "pins": {
      const pins = view === "pins";
      const g = groups((r) => (pins ? r.postalCode : r.state) || "—").sort((a, b) => b.summary.orders - a.summary.orders);
      return {
        title: pins ? "By PIN code" : "By state",
        subtitle,
        rows: g.map((x) => ({ key: x.key, name: x.label, ...groupRow(x.summary) })),
        columns: [col("name", pins ? "PIN code" : "State", { width: 1.4 }), num("orders", "Orders"), num("cost_per_order", "Avg delivery cost (₹)"), num("rto_pct", "RTO %"), num("rto_loss", "RTO loss (₹)"), num("roi", "Delivery ROI %")],
      };
    }
    case "price_bands": {
      const g = groups(priceBand, (k) => PRICE_BANDS.find((b) => b.key === k)!.label).sort((a, b) => a.key.localeCompare(b.key));
      return {
        title: "By selling price",
        subtitle,
        rows: g.map((x) => ({ key: x.key, name: x.label, ...groupRow(x.summary) })),
        columns: [col("name", "Selling price band"), num("orders", "Orders"), num("sales", "Sales (₹)"), num("cost", "Total delivery cost (₹)"), num("cost_pct", "Delivery cost %"), num("rto_pct", "RTO %"), num("roi", "Delivery ROI %")],
      };
    }
    case "weight_slabs": {
      const g = groups(weightSlab, (k) => WEIGHT_SLABS.find((b) => b.key === k)!.label).sort((a, b) => a.key.localeCompare(b.key));
      return {
        title: "By weight",
        subtitle,
        rows: g.map((x) => ({ key: x.key, name: x.label, ...groupRow(x.summary), weight: x.summary.weightKg })),
        columns: [col("name", "Weight slab"), num("orders", "Orders"), num("weight", "Total weight (kg)"), num("cost_per_order", "Avg cost / order (₹)"), num("cost_per_kg", "Cost / kg (₹)"), num("cost", "Total delivery cost (₹)")],
      };
    }
    case "orders":
      return { title: "Orders", subtitle, rows: rows.map(orderRecord), columns: ORDER_COLUMNS };
  }
}

/** One order with every charge column (page table and exports). */
export function orderRecord(r: OrderRow): Row {
  return {
    key: r.shipmentId,
    order: r.orderNo ?? r.awb ?? "—",
    awb: r.awb,
    date: r.day,
    customer: r.customer,
    state: r.state,
    pin: r.postalCode,
    courier: r.carrier,
    payment: r.paymentType === "COD" ? "COD" : "Prepaid",
    status: BUCKET_LABEL[r.bucket],
    weight: r.weightKg,
    selling: r.sellingPrice,
    discount: r.discount,
    shipping: r.shippingCharged,
    gst_collected: r.gstCollected,
    final: r.finalOrderValue,
    freight: r.freight,
    cod: r.codCharge,
    rto_freight: r.rtoFreight,
    reverse: r.reverseFreight,
    other: r.otherCharges,
    courier_gst: r.courierGst,
    cost: r.totalDeliveryCost,
    gateway: r.gatewayFee,
    shopify: r.shopifyFee,
    fees_gst: r.feesGst,
    selling_charges: r.totalSellingCharges,
    net: r.netRealisation,
    cost_pct: r.deliveryCostPct,
    roi: r.roiPct,
    rto_loss: r.rtoLoss,
    basis: r.basis === "NONE" ? "No charges yet" : r.estimated ? "Estimated" : r.basis === "ACTUAL" ? "Actual" : "Quoted at booking",
    source: r.source === "shopify" ? "Shopify" : "Shipment",
  };
}

export const ORDER_COLUMNS: Column<Row>[] = [
  col("order", "Order"),
  col("awb", "AWB"),
  col("date", "Date"),
  col("customer", "Customer", { width: 1.4 }),
  col("state", "State"),
  col("pin", "PIN"),
  col("courier", "Courier"),
  col("payment", "Payment"),
  col("status", "Status"),
  num("weight", "Weight (kg)"),
  num("selling", "Selling price (₹)"),
  num("discount", "Discount (₹)"),
  num("shipping", "Shipping charged (₹)"),
  num("gst_collected", "GST collected (₹)"),
  num("final", "Final order value (₹)"),
  num("freight", "Forward freight (₹)"),
  num("cod", "COD charges (₹)"),
  num("rto_freight", "RTO freight (₹)"),
  num("reverse", "Reverse freight (₹)"),
  num("other", "Other courier charges (₹)"),
  num("courier_gst", "GST on courier charges (₹)"),
  num("cost", "Total delivery cost (₹)"),
  num("gateway", "Gateway fee (₹)"),
  num("shopify", "Shopify fee (₹)"),
  num("fees_gst", "GST on fees (₹)"),
  num("selling_charges", "Total selling charges (₹)"),
  num("net", "Net realisation (₹)"),
  num("cost_pct", "Delivery cost %"),
  num("roi", "Delivery ROI %"),
  num("rto_loss", "RTO loss (₹)"),
  col("basis", "Charges"),
  col("source", "Selling data from"),
];

/** Views in the "export this view" workbook. */
export const WORKBOOK_VIEWS: AnalyticsView[] = ["summary", "trend", "payment", "couriers", "states", "pins", "price_bands", "weight_slabs", "orders"];
