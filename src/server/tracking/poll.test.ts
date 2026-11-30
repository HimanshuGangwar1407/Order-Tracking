import { describe, expect, it } from "vitest";
import { runPoll, type DueShipment } from "./poll";
import { pollRetryAt } from "./state";
import type { IngestOutcome } from "./ingest";

const ok = {} as IngestOutcome;
const ship = (id: string, adapterKey = "ekart", courierCode = adapterKey): DueShipment => ({ id, adapterKey, courierCode });

describe("runPoll", () => {
  it("skips couriers that aren't configured and counts failures without stopping", async () => {
    const seen: string[] = [];
    const summary = await runPoll([ship("a"), ship("b"), ship("c", "delhivery"), ship("d")], {
      refresh: async (id) => {
        seen.push(id);
        if (id === "b") throw new Error("Ekart: HTTP 503");
        return ok;
      },
      budgetMs: 10_000,
      isConfigured: (key) => key === "ekart",
      concurrencyFor: () => 2,
    });
    expect(seen.sort()).toEqual(["a", "b", "d"]);
    expect(summary).toMatchObject({ due: 4, processed: 3, ok: 2, failed: 1, skippedNotConfigured: 1, stoppedForTime: false });
    expect(summary.byCourier).toEqual({ ekart: { ok: 2, failed: 1, skipped: 0 }, delhivery: { ok: 0, failed: 0, skipped: 1 } });
    expect(summary.errors).toEqual([{ shipmentId: "b", message: "Ekart: HTTP 503" }]);
  });

  it("never runs more calls in parallel than the courier allows", async () => {
    let active = 0;
    let peak = 0;
    await runPoll(Array.from({ length: 8 }, (_, i) => ship(`s${i}`)), {
      refresh: async () => {
        peak = Math.max(peak, ++active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return ok;
      },
      budgetMs: 10_000,
      isConfigured: () => true,
      concurrencyFor: () => 2,
    });
    expect(peak).toBe(2);
  });

  it("stops picking new work when the time budget is spent", async () => {
    let t = 0;
    const summary = await runPoll(Array.from({ length: 5 }, (_, i) => ship(`s${i}`)), {
      refresh: async () => {
        t += 10_000;
        return ok;
      },
      clock: () => t,
      budgetMs: 25_000,
      isConfigured: () => true,
      concurrencyFor: () => 1,
    });
    expect(summary.processed).toBe(3);
    expect(summary.stoppedForTime).toBe(true);
  });
});

describe("pollRetryAt", () => {
  const now = new Date("2026-11-30T00:00:00Z");
  const minutes = (iso: string) => (Date.parse(iso) - now.getTime()) / 60_000;
  it("backs off exponentially and caps at 24h", () => {
    expect(minutes(pollRetryAt(1, now, () => 0))).toBe(15);
    expect(minutes(pollRetryAt(3, now, () => 0))).toBe(60);
    expect(minutes(pollRetryAt(20, now, () => 0))).toBe(24 * 60);
    expect(minutes(pollRetryAt(1, now, () => 1))).toBeCloseTo(16.5);
  });
});
