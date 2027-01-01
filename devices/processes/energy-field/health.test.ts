import { describe, expect, it } from "vitest";
import { count, healthOf, HEALTH_DEFAULTS as H, issuesOf, newCounters, useWeights, type BatteryUse, type Health } from "./health.ts";
import { dispatch, nextSoc, splitBattery, type BatteryState, type Strategy } from "./model.ts";

const DAY = 86_400_000;
const u = (over: Partial<Health> = {}): Health & { temperatureC: number | null } => ({ cycles: 500, ratedCycles: 6000, cyclesPerDay: 1, capacityPct: 98, efficiencyPct: 94, measuredPct: 100, yearsLeft: 10, temperatureC: 25, ...over });

describe("the measured capacity and efficiency", () => {
  it("finds a unit's own from its power and charge alone, the reading rounded to 1 %", () => {
    for (const round of [(x: number) => x, Math.round]) {
      let c = newCounters(0);
      let soc = 20;
      for (let i = 0; i < 3000; i++) {
        const kw = Math.floor(i / 120) % 2 ? 20 : -20 / 0.96 ** 2; // as much back as was taken
        const after = nextSoc({ capacityKwh: 67 * 0.9, socPct: soc }, kw, 1 / 60, 0.96);
        c = count(c, kw, 1 / 60, round(soc), round(after));
        soc = after;
      }
      const h = healthOf(c, { capacityKwh: 67 }, H, 30 * DAY);
      expect(Math.abs(h.capacityPct! - 90)).toBeLessThan(1.5);
      expect(Math.abs(h.efficiencyPct! - 0.96 * 0.96 * 100)).toBeLessThan(1.5);
    }
  });

  it("says nothing before enough charge moved both ways, and no forecast in the first days", () => {
    let c = count(newCounters(0), -20, 1, 20, 49);
    expect(healthOf(c, { capacityKwh: 67 }, H, DAY)).toMatchObject({ capacityPct: null, efficiencyPct: null, measuredPct: 0, yearsLeft: null });
    c = count(c, 20, 0.5, 49, 34);
    expect(healthOf(c, { capacityKwh: 67 }, H, DAY).measuredPct).toBeCloseTo(60);
  });

  it("counts the cycles made before the monitor and forecasts the rest", () => {
    const c = { ...newCounters(0), dischargedKwh: 670 }; // 10 cycles in 10 days
    const h = healthOf(c, { capacityKwh: 67, cyclesBefore: 2360, ratedCycles: 6000 }, H, 10 * DAY);
    expect(h.cycles).toBeCloseTo(2370);
    expect(h.yearsLeft).toBeCloseTo(3630 / 365);
  });
});

describe("a unit against the others", () => {
  it("names the one worn out, the weaker, the lossy, the hot - and leaves a small difference alone", () => {
    const three = [u(), u({ capacityPct: 99 }), u({ capacityPct: 101 })];
    expect(issuesOf(0, [u({ capacityPct: 94 }), ...three], H)).toEqual([]);
    expect(issuesOf(0, [u({ capacityPct: 85 }), ...three], H)).toEqual(["weaker"]);
    expect(issuesOf(0, [u({ capacityPct: 69 }), ...three], H)).toEqual(["worn"]);
    expect(issuesOf(0, [u({ efficiencyPct: 88, temperatureC: 47 }), ...three], H)).toEqual(["losses", "hot"]);
    expect(issuesOf(0, [u({ capacityPct: 60, efficiencyPct: null }), u()], { ...H, endOfLifePct: 50 })).toEqual([]);
  });
});

describe("the strategies of use", () => {
  const cyc = [700, 1900, 300, 1250];
  const factor = [1.01, 0.94, 1.04, 0.98];
  /** `days` of a daily cycle of `share` of the array: each unit's full cycles a day. */
  const run = (use: BatteryUse, share: number, days = 60) => {
    const s = { mode: "auto", socMinPct: 10, socMaxPct: 95, reservePct: 20, exportAllowed: true, maxImportKw: null, maxExportKw: null } as Strategy;
    const units: BatteryState[] = factor.map(() => ({ capacityKwh: 67, socPct: 50, maxChargeKw: 60, maxDischargeKw: 60, enabled: true }));
    const given = [0, 0, 0, 0];
    const kwAll = (268 * share) / 4;
    for (let i = 0; i < days * 24 * 12; i++) {
      const hour = Math.floor(i / 12) % 24;
      const ask = hour < 4 ? -kwAll * 1.07 : hour >= 12 && hour < 16 ? kwAll : 0;
      const weights = useWeights(use, units.map((_, k) => u({ cycles: cyc[k] + given[k] / 67, capacityPct: factor[k] * 100 })));
      units.forEach((x, k) => (x.loadShare = weights[k]));
      const d = dispatch(0, 0, units, s, { buyNow: 1, sellNow: 1, rankNow: 0.5 }, 1 / 12, ask, 20);
      const parts = splitBattery(units, d.batteryKw, s, 1 / 12);
      units.forEach((x, k) => {
        x.socPct = nextSoc({ capacityKwh: 67 * factor[k], socPct: x.socPct }, parts[k], 1 / 12);
        given[k] += Math.max(0, parts[k]) / 12;
      });
    }
    return given.map((g) => g / 67 / days);
  };

  it("lean on the right units on a part cycle", () => {
    const even = run("evenWear", 0.3);
    expect(even[2]).toBeGreaterThan(even[1] * 1.5); // the least worn works more than the most worn
    const spare = run("spareWeak", 0.3);
    expect(spare[2]).toBeGreaterThan(spare[1] * 1.5);
    const weak = run("weakFirst", 0.3);
    expect(weak[1]).toBeGreaterThan(weak[2] * 1.5);
  });

  it("give the same energy whichever is chosen", () => {
    const total = (use: BatteryUse) => run(use, 0.3).reduce((a, b) => a + b, 0);
    for (const use of ["evenWear", "spareWeak", "weakFirst"] as const) expect(total(use)).toBeCloseTo(total("balanced"), 1);
  });
});
