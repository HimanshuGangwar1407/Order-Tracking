import type { NormalizedStatus } from "@/lib/couriers/types";

/** Display metadata for normalised statuses. Colours: green delivered, blue in transit,
 * amber delayed/hold, red exception/RTO, grey pre-pickup/cancelled. */
export type StatusTone = "green" | "blue" | "amber" | "red" | "grey";

export const STATUS_META: Record<NormalizedStatus, { label: string; tone: StatusTone }> = {
  CREATED: { label: "Created", tone: "grey" },
  PICKUP_SCHEDULED: { label: "Pickup scheduled", tone: "grey" },
  PICKED_UP: { label: "Picked up", tone: "blue" },
  IN_TRANSIT: { label: "In transit", tone: "blue" },
  AT_HUB: { label: "At hub", tone: "blue" },
  OUT_FOR_DELIVERY: { label: "Out for delivery", tone: "blue" },
  DELIVERED: { label: "Delivered", tone: "green" },
  DELIVERY_FAILED: { label: "Delivery failed (NDR)", tone: "red" },
  ON_HOLD: { label: "On hold", tone: "amber" },
  DELAYED: { label: "Delayed", tone: "amber" },
  RTO_INITIATED: { label: "RTO initiated", tone: "red" },
  RTO_DELIVERED: { label: "RTO delivered", tone: "red" },
  LOST: { label: "Lost", tone: "red" },
  DAMAGED: { label: "Damaged", tone: "red" },
  CANCELLED: { label: "Cancelled", tone: "grey" },
};

export const TONE_CLASSES: Record<StatusTone, { badge: string; dot: string }> = {
  green: { badge: "bg-emerald-50 text-emerald-700 ring-emerald-600/20", dot: "bg-emerald-500" },
  blue: { badge: "bg-blue-50 text-blue-700 ring-blue-600/20", dot: "bg-blue-500" },
  amber: { badge: "bg-amber-50 text-amber-800 ring-amber-600/30", dot: "bg-amber-500" },
  red: { badge: "bg-red-50 text-red-700 ring-red-600/20", dot: "bg-red-500" },
  grey: { badge: "bg-slate-100 text-slate-700 ring-slate-500/20", dot: "bg-slate-400" },
};
