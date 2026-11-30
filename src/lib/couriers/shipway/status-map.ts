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
};

export const shipwayStatusMap = defineMapping({ courier: "shipway", codes });
