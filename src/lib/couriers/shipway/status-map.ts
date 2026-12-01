import { defineMapping } from "../mapping";
import type { NormalizedStatus } from "../types";

/**
 * Shipway `shipment_status` codes → normalised status. Shipway is an aggregator: these codes are
 * Shipway's own, whichever courier carries the parcel. Sources (docs/couriers/shipway/README.md):
 * the "Shipment Status Description" table (getorders) plus PKF and OFD from the Tracking API.
 *
 * Scan-history lines are the carriers' free text and carry no code: they're kept on the timeline
 * but only the coded current status moves the shipment.
 */
export const SHIPWAY_STATUS_LABELS: Record<string, string> = {
  DEL: "Delivered",
  INT: "In Transit",
  UND: "Undelivered",
  RTO: "RTO",
  RTD: "RTO Delivered",
  CAN: "Canceled",
  SCH: "Shipment Booked",
  ONH: "On Hold",
  OOD: "Out For Delivery",
  OFD: "Out for Delivery",
  NFI: "Status Pending",
  NFIDS: "NFID",
  PKF: "Pickup Failed",
  PCAN: "Pickup Cancelled",
  // Reverse (return pickups)
  RSCH: "Pickup Scheduled",
  ROOP: "Out for Pickup",
  RPKP: "Shipment Picked Up",
  RINT: "Return In Transit",
  RDEL: "Return Delivered",
  RPSH: "Pickup Rescheduled",
  RCAN: "Return Request Cancelled",
  RCLO: "Return Request Closed",
  RSMD: "Pickup Delayed",
  ROTH: "Others",
  RPF: "Pickup Failed",
};

/**
 * Documented codes that say nothing about where the parcel is ("Status Pending", "NFID",
 * "Others"). Deliberately unmapped: stored and flagged, never moving the shipment's status.
 */
export const SHIPWAY_NO_STATUS_CODES = ["NFI", "NFIDS", "ROTH"] as const;

const codes: Record<string, NormalizedStatus> = {
  // Forward
  SCH: "CREATED",
  PKF: "ON_HOLD", // pickup failed: still with us (as Delhivery "Not Picked" / Ekart "Not Picked")
  PCAN: "CANCELLED",
  ONH: "ON_HOLD",
  INT: "IN_TRANSIT",
  OOD: "OUT_FOR_DELIVERY",
  OFD: "OUT_FOR_DELIVERY",
  UND: "DELIVERY_FAILED",
  DEL: "DELIVERED",
  RTO: "RTO_INITIATED",
  RTD: "RTO_DELIVERED",
  CAN: "CANCELLED",
  // Reverse pickups (customer → us)
  RSCH: "PICKUP_SCHEDULED",
  RPSH: "PICKUP_SCHEDULED",
  ROOP: "PICKUP_SCHEDULED", // field executive out to collect
  RSMD: "DELAYED",
  RPF: "ON_HOLD",
  RPKP: "PICKED_UP",
  RINT: "IN_TRANSIT",
  RDEL: "DELIVERED", // return delivered to us (reverse pickup complete)
  RCAN: "CANCELLED",
  RCLO: "CANCELLED",
  // The Tracking API (api/tracking) returns `shipment_status` in words, not the codes above.
  // These are the values seen on a live account (2026-12-01); matched case-insensitively.
  "AWB ASSIGNED": "CREATED",
  "OUT FOR PICKUP": "PICKUP_SCHEDULED",
  "PICKUP EXCEPTION": "ON_HOLD",
  "PICKED UP": "PICKED_UP",
  "IN TRANSIT": "IN_TRANSIT",
  "OUT FOR DELIVERY": "OUT_FOR_DELIVERY",
  UNDELIVERED: "DELIVERY_FAILED",
  DELIVERED: "DELIVERED",
  "RTO IN TRANSIT": "RTO_INITIATED",
  "RTO DELIVERED": "RTO_DELIVERED",
  CANCELED: "CANCELLED",
  CANCELLED: "CANCELLED",
};

/** True when a Shipway status (code or word form) means delivered to the consignee. */
export const isShipwayDelivered = (status: string | null | undefined) => /^(DEL|DELIVERED)$/i.test((status ?? "").trim());

export const shipwayStatusMap = defineMapping({ courier: "shipway", codes });
