import { defineMapping } from "../mapping";

/** Status mapping for the simulated "mock" courier. Codes are invented for the simulation only. */
export const mockMapping = defineMapping({
  courier: "mock",
  codes: {
    BKD: "CREATED", // Shipment booked
    PUS: "PICKUP_SCHEDULED",
    PKD: "PICKED_UP",
    ITR: "IN_TRANSIT",
    CUS: "IN_TRANSIT", // Customs clearance in progress (international)
    HUB: "AT_HUB",
    OFD: "OUT_FOR_DELIVERY",
    DLV: "DELIVERED",
    UDL: "DELIVERY_FAILED",
    HLD: "ON_HOLD",
    DLY: "DELAYED",
    RTI: "RTO_INITIATED",
    RTT: "RTO_INITIATED", // RTO in transit back to origin
    RTD: "RTO_DELIVERED",
    LST: "LOST",
    DMG: "DAMAGED",
    CAN: "CANCELLED",
    // NTF ("Notification sent to consignee") is intentionally NOT mapped, so the mock exercises
    // the "unmapped status" path.
  },
  patterns: [{ match: /shipment\s+delayed/i, status: "DELAYED" }],
});
