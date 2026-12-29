import { describe, expect, it } from "vitest";
import { priceSlots, withoutOverlaps } from "./pricing.ts";

const H = 3_600_000;
const Q = H / 4;

describe("the market slots without overlaps", () => {
  it("cuts an hourly slot that stands over the hour's quarters", () => {
    const stored = [
      { t: 0, minutes: 60, eurMwh: 40 },
      { t: Q, minutes: 15, eurMwh: 41 },
      { t: 2 * Q, minutes: 15, eurMwh: 42 },
      { t: 3 * Q, minutes: 15, eurMwh: 43 },
      { t: H, minutes: 60, eurMwh: 50 },
    ];
    const slots = withoutOverlaps(stored);
    expect(slots.map((s) => s.minutes)).toEqual([15, 15, 15, 15, 60]);
    expect(slots.reduce((a, s) => a + s.minutes, 0)).toBe(120);
  });

  it("leaves whole slots and gaps as they are, puts them in order", () => {
    const slots = withoutOverlaps([{ t: 3 * H, minutes: 60 }, { t: 0, minutes: 60 }]);
    expect(slots).toEqual([{ t: 0, minutes: 60 }, { t: 3 * H, minutes: 60 }]);
  });

  it("prices each minute once", () => {
    const spot = withoutOverlaps([{ t: 0, minutes: 60, eurMwh: 100 }, { t: Q, minutes: 45, eurMwh: 200 }]);
    const priced = priceSlots(spot, { mode: "market", surchargeCtKwh: 17.5 }, { mode: "market" }, "Europe/Berlin", 0, H);
    expect(priced.map((p) => [p.minutes, p.buyCtKwh])).toEqual([[15, 27.5], [45, 37.5]]);
  });
});
