import { defineMapping } from "../mapping";

/**
 * Ekart statuses → our normalised model. Every value of `swift_status` in
 * docs/couriers/ekart/spec.yaml (v3.8.10) is listed. Anything else Ekart sends is stored with
 * status NULL ("unmapped"), shown on the timeline, and doesn't change the shipment's status.
 *
 * NDR (non-delivery) reasons arrive separately as `ndrStatus` and are kept in the event text.
 */
export const ekartStatusMap = defineMapping({
  courier: "ekart",
  codes: {
    "Order Placed": "CREATED",
    "Pickup Scheduled": "PICKUP_SCHEDULED",
    "Pickup Pending": "PICKUP_SCHEDULED",
    "Out for Pickup": "PICKUP_SCHEDULED",
    "Not Picked": "ON_HOLD", // pickup attempt failed; needs follow-up
    "Picked Up": "PICKED_UP",
    "Pickup Cancelled": "CANCELLED",
    "In Transit": "IN_TRANSIT",
    "Shipment Delayed": "DELAYED",
    "Out for Delivery": "OUT_FOR_DELIVERY",
    Undelivered: "DELIVERY_FAILED",
    Delivered: "DELIVERED",
    Cancelled: "CANCELLED",
    "Seller Cancelled": "CANCELLED",
    "Not Serviceable": "ON_HOLD", // Ekart can't serve the destination; needs action
    "RTO Requested": "RTO_INITIATED",
    "Seller RTO Requested": "RTO_INITIATED",
    "RTO In Transit": "RTO_INITIATED",
    "RTO Out for Delivery": "RTO_INITIATED",
    "RTO Shipment Delayed": "RTO_INITIATED", // still returning; stays in the RTO flow
    "RTO Failed": "RTO_INITIATED", // return delivery to us failed; still an RTO exception
    "RTO Delivered": "RTO_DELIVERED",
    Lost: "LOST",
    Damaged: "DAMAGED",
  },
});
