/**
 * Parcel weights (pure: unit-tested). Couriers bill the higher of the dead (actual) weight and
 * the volumetric weight, L × W × H (cm) / 5000 per box: the divisor Delhivery returns in its live
 * charge response and the common Indian express standard.
 */
export const VOLUMETRIC_DIVISOR = 5000;

export interface PackageSize {
  /** Dead weight of the whole shipment, kg. */
  deadKg: number;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  /** Identical boxes, each of the given size. */
  boxes?: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function volumetricKg(p: PackageSize, divisor = VOLUMETRIC_DIVISOR): number {
  if (!p.lengthCm || !p.widthCm || !p.heightCm) return 0;
  return r2(((p.lengthCm * p.widthCm * p.heightCm) / divisor) * Math.max(1, p.boxes ?? 1));
}

export function chargeableKg(p: PackageSize, divisor = VOLUMETRIC_DIVISOR): number {
  return r2(Math.max(p.deadKg, volumetricKg(p, divisor)));
}
