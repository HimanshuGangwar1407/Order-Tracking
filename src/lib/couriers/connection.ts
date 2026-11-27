/**
 * Connection state shown on the Couriers settings page. Pure, so it's unit-tested.
 *
 * - not_configured: the courier's required env variables are missing/invalid
 * - error:          unknown adapter, or the most recent sync failed
 * - connected:      configured, and the last sync (if any) succeeded
 */
export type ConnectionState = "connected" | "not_configured" | "error";

export interface ConnectionInput {
  registered: boolean;
  envConfigured: boolean;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
}

export function connectionState(input: ConnectionInput): ConnectionState {
  if (!input.registered) return "error";
  if (!input.envConfigured) return "not_configured";
  if (input.lastErrorAt) {
    const error = Date.parse(input.lastErrorAt);
    const success = input.lastSuccessAt ? Date.parse(input.lastSuccessAt) : Number.NEGATIVE_INFINITY;
    if (error >= success) return "error";
  }
  return "connected";
}

export const CONNECTION_META: Record<ConnectionState, { label: string; tone: "green" | "grey" | "red" }> = {
  connected: { label: "Connected", tone: "green" },
  not_configured: { label: "Not configured", tone: "grey" },
  error: { label: "Error", tone: "red" },
};
