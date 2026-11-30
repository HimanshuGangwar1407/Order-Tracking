import { defineMapping } from "../mapping";

/**
 * Delhivery status → normalised status. Delhivery statuses only make sense together with their
 * StatusType (e.g. "Pending" is forward at the DC for UD, but returning for RT), so events carry
 * rawCode = "<StatusType>/<Status>" and only those combinations are mapped. Every combination in
 * the official docs is listed (docs/couriers/delhivery/README.md); others are stored unmapped.
 */
export const delhiveryStatusMap = defineMapping({
  courier: "delhivery",
  codes: {
    // Forward (UD → DL)
    "UD/Manifested": "CREATED",
    "UD/Not Picked": "ON_HOLD", // not yet picked up from our warehouse
    "UD/In Transit": "IN_TRANSIT",
    "UD/Pending": "AT_HUB", // reached the delivery centre, not yet out for delivery
    "UD/Dispatched": "OUT_FOR_DELIVERY",
    "DL/Delivered": "DELIVERED",
    // Return to origin (RT → DL/RTO)
    "RT/In Transit": "RTO_INITIATED",
    "RT/Pending": "RTO_INITIATED",
    "RT/Dispatched": "RTO_INITIATED",
    "DL/RTO": "RTO_DELIVERED",
    // Reverse pickups (PP → PU → DL/DTO, or CN)
    "PP/Open": "PICKUP_SCHEDULED",
    "PP/Scheduled": "PICKUP_SCHEDULED",
    "PP/Dispatched": "PICKUP_SCHEDULED", // field executive out to collect
    "PU/In Transit": "IN_TRANSIT",
    "PU/Pending": "AT_HUB",
    "PU/Dispatched": "OUT_FOR_DELIVERY", // on its way to us
    "DL/DTO": "DELIVERED", // delivered to origin (reverse pickup complete)
    "CN/Canceled": "CANCELLED",
    "CN/Closed": "CANCELLED",
  },
});
