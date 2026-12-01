/** RTO (return to origin) reason codes, shared by the server and client. */
export const RTO_REASONS = [
  ["CUSTOMER_REFUSED", "Customer refused"],
  ["NOT_AVAILABLE", "Customer not available"],
  ["ADDRESS_ISSUE", "Address issue"],
  ["COD_NOT_READY", "COD amount not ready"],
  ["DAMAGED", "Damaged in transit"],
  ["OTHER", "Other"],
] as const;

export const RTO_STATUS_LABELS: Record<string, string> = { INITIATED: "Initiated", IN_TRANSIT: "Returning", RECEIVED: "Received", CLOSED: "Closed" };
export const COD_STATUS_LABELS: Record<string, string> = { PENDING: "Pending", COLLECTED: "Collected by courier", REMITTED: "Remitted", DISPUTED: "Disputed" };
