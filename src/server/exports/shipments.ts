import { STATUS_META } from "@/lib/status";
import type { NormalizedStatus } from "@/lib/couriers/types";
import { carriedBy } from "@/lib/couriers/carrier";
import type { Column, Table } from "./formats";

export interface ExportShipment {
  order_no: string;
  invoice_no: string | null;
  awb: string | null;
  ship_to_name: string | null;
  ship_to_phone: string | null;
  ship_to_city: string | null;
  ship_to_state: string | null;
  ship_to_country: string;
  payment_type: string;
  cod_amount: number | null;
  declared_value: number | null;
  current_status: string;
  last_location: string | null;
  created_at: string;
  shipment_date?: string | null;
  dispatched_at: string | null;
  edd: string | null;
  delivered_at: string | null;
  is_delayed: boolean;
  is_demo?: boolean;
  courier: { name: string } | null;
  carrier_name?: string | null;
  items?: { sku: string; name: string; batch_no: string | null; qty: number }[];
}

function inTz(iso: string | null, tz: string, withTime = true): string {
  if (!iso) return "";
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return withTime ? `${g("year")}-${g("month")}-${g("day")} ${g("hour")}:${g("minute")}` : `${g("year")}-${g("month")}-${g("day")}`;
}

export function shipmentsTable(rows: ExportShipment[], tz: string, subtitle?: string): Table<ExportShipment> {
  const columns: Column<ExportShipment>[] = [
    { key: "awb", label: "AWB", value: (r) => r.awb, width: 1.3 },
    { key: "order", label: "Order no.", value: (r) => r.order_no },
    { key: "invoice", label: "Invoice no.", value: (r) => r.invoice_no },
    { key: "courier", label: "Courier", value: (r) => r.courier?.name },
    { key: "carrier", label: "Carried by", value: (r) => carriedBy(r.carrier_name, r.courier?.name) },
    { key: "status", label: "Status", value: (r) => STATUS_META[r.current_status as NormalizedStatus]?.label ?? r.current_status, width: 1.2 },
    { key: "delayed", label: "Delayed", value: (r) => (r.is_delayed ? "Yes" : "") , width: 0.6 },
    { key: "customer", label: "Customer", value: (r) => r.ship_to_name, width: 1.4 },
    { key: "phone", label: "Phone", value: (r) => r.ship_to_phone },
    { key: "city", label: "City", value: (r) => r.ship_to_city },
    { key: "state", label: "State", value: (r) => r.ship_to_state },
    { key: "country", label: "Country", value: (r) => r.ship_to_country, width: 0.6 },
    { key: "payment", label: "Payment", value: (r) => r.payment_type, width: 0.8 },
    { key: "cod", label: "COD amount", value: (r) => r.cod_amount, numeric: true, width: 0.9 },
    { key: "value", label: "Value", value: (r) => r.declared_value, numeric: true, width: 0.9 },
    { key: "products", label: "Products (SKU x qty, batch)", value: (r) => (r.items ?? []).map((i) => `${i.sku} x${i.qty}${i.batch_no ? ` (${i.batch_no})` : ""}`).join("; "), width: 2.2 },
    { key: "created", label: "Date", value: (r) => inTz(r.shipment_date ?? r.created_at, tz) },
    { key: "dispatched", label: "Dispatched", value: (r) => inTz(r.dispatched_at, tz) },
    { key: "edd", label: "EDD", value: (r) => r.edd ?? "", width: 0.8 },
    { key: "delivered", label: "Delivered", value: (r) => inTz(r.delivered_at, tz) },
    { key: "location", label: "Last location", value: (r) => r.last_location, width: 1.4 },
  ];
  return { title: "Shipments", subtitle, columns, rows };
}
