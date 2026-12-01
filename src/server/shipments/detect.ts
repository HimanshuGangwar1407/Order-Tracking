// Not marked server-only so it can be unit-tested; callers pass the adapter factory.
import type { CarrierAdapter } from "@/lib/couriers/types";

/**
 * Work out which courier an AWB belongs to: a format guess first (Ekart AWBs start with "FMP",
 * Delhivery's are 10–14 digits), then ask the couriers' tracking APIs (read-only) in that order
 * and take the first one that knows the AWB.
 */
export function guessByFormat(awb: string): string | null {
  if (/^FMP[A-Z]?\d{6,}$/i.test(awb)) return "ekart";
  if (/^\d{10,14}$/.test(awb)) return "delhivery";
  return null;
}

export interface DetectCourier {
  id: string;
  code: string;
}

export async function detectCouriers(
  awbs: string[],
  couriers: DetectCourier[],
  adapterFor: (code: string) => CarrierAdapter | null,
  opts: { maxProbes?: number; budgetMs?: number } = {},
): Promise<Map<string, string | null>> {
  const started = Date.now();
  const result = new Map<string, string | null>();
  let probes = 0;
  for (const awb of [...new Set(awbs)]) {
    const guess = guessByFormat(awb);
    const ordered = [...couriers].sort((a, b) => Number(b.code === guess) - Number(a.code === guess));
    let found: string | null = null;
    for (const c of ordered) {
      if (probes >= (opts.maxProbes ?? 60) || Date.now() - started > (opts.budgetMs ?? 20_000)) break;
      const adapter = adapterFor(c.code);
      if (!adapter) continue;
      probes++;
      try {
        await adapter.getTracking({ awb });
        found = c.id;
        break;
      } catch {
        // not this courier (or it's down): try the next
      }
    }
    result.set(awb, found);
  }
  return result;
}
