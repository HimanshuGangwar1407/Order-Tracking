/**
 * Every courier integration the app knows about: ONE LINE PER COURIER.
 * To add a courier, create `src/lib/couriers/<name>/` (see docs/ADDING_A_COURIER.md) and add:
 *
 *   export { delhiveryCourier } from "./<name>/adapter";
 *
 * (Explicit exports keep the serverless bundle deterministic: no filesystem discovery.)
 */
export { mockCourier } from "./mock/adapter";
export { ekartCourier } from "./ekart/adapter";
export { delhiveryCourier } from "./delhivery/adapter";
export { shipwayCourier } from "./shipway/adapter";
