import { describe, expect, it } from "vitest";
import { batteryTerminals, dispatch, nextSoc, splitBattery, type BatteryState, type Strategy } from "./model.ts";

const s = { socMinPct: 10, socMaxPct: 95 } as Strategy;
const unit = (socPct: number, over: Partial<BatteryState> = {}): BatteryState => ({ capacityKwh: 67, socPct, maxChargeKw: 60, maxDischargeKw: 60, enabled: true, ...over });
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const TICK_H = 5 / 3600;

describe("the array's power split over its units", () => {
  it("gives equal units equal parts, a fuller one more on discharge and less on charge", () => {
    expect(splitBattery([unit(50), unit(50)], 40, s, TICK_H)).toEqual([20, 20]);
    const out = splitBattery([unit(60), unit(40)], 40, s, TICK_H);
    expect(out[0]).toBeGreaterThan(out[1]);
    expect(sum(out)).toBeCloseTo(40);
    const taken = splitBattery([unit(60), unit(40)], -40, s, TICK_H);
    expect(Math.abs(taken[0])).toBeLessThan(Math.abs(taken[1]));
    expect(sum(taken)).toBeCloseTo(-40);
  });

  it("never exceeds a unit's power - the rest goes to the others; a disabled or an empty one gives nothing", () => {
    const out = splitBattery([unit(90), unit(20)], 100, s, TICK_H);
    expect(out[0]).toBe(60);
    expect(out[1]).toBeCloseTo(40);
    expect(splitBattery([unit(50, { enabled: false }), unit(10), unit(50)], 30, s, TICK_H)).toEqual([0, 0, 30]);
    expect(splitBattery([unit(10)], 30, s, TICK_H)).toEqual([0]);
  });

  it("keeps units that differ near each other over many cycles, never the same", () => {
    const own = [
      { factor: 1.01, efficiency: 0.972 },
      { factor: 0.94, efficiency: 0.962 },
      { factor: 1.04, efficiency: 0.975 },
      { factor: 0.98, efficiency: 0.966 },
    ];
    const units = own.map(() => unit(50));
    let widest = 0;
    for (let i = 0; i < 60 * 24 * 60; i++) {
      const kw = Math.floor(i / 480) % 2 ? 20 : -20;
      const parts = splitBattery(units, kw, s, 1 / 60);
      units.forEach((u, k) => (u.socPct = nextSoc({ capacityKwh: u.capacityKwh * own[k].factor, socPct: u.socPct }, parts[k], 1 / 60, own[k].efficiency)));
      const socs = units.map((u) => u.socPct);
      widest = Math.max(widest, Math.max(...socs) - Math.min(...socs));
    }
    expect(widest).toBeGreaterThan(1);
    expect(widest).toBeLessThan(15);
  });
});

describe("units with a part of the power and an upper bound of their own", () => {
  it("gives a unit with a greater share more, and charges none over its own bound", () => {
    const out = splitBattery([unit(50, { loadShare: 1.1 }), unit(50, { loadShare: 0.9 })], 40, s, TICK_H);
    expect(out[0]).toBeCloseTo(22);
    expect(out[1]).toBeCloseTo(18);
    expect(splitBattery([unit(93, { socMaxPct: 93 }), unit(80)], -20, s, TICK_H)).toEqual([0, -20]);
  });

  it("holds the reserve for the array as a whole: units on both sides of it, the mean at it", () => {
    const auto = { ...s, mode: "auto", reservePct: 20, exportAllowed: true, maxImportKw: null, maxExportKw: null } as Strategy;
    const prices = { buyNow: 1, sellNow: 1, rankNow: 0.5 };
    expect(dispatch(0, 100, [unit(24), unit(16)], auto, prices, TICK_H, 50, 20).batteryKw).toBeCloseTo(0);
    expect(dispatch(0, 100, [unit(24), unit(18)], auto, prices, TICK_H, 50, 20).batteryKw).toBeCloseTo(50);
  });
});

describe("a simulated unit's terminals", () => {
  it("sags on discharge, rises on charge, a worse unit more and warmer", () => {
    const rest = batteryTerminals(700, 50, 0, 60);
    const good = batteryTerminals(700, 50, 30, 60, 0.975);
    const bad = batteryTerminals(700, 50, 30, 60, 0.96);
    expect(good.voltage).toBeLessThan(rest.voltage);
    expect(bad.voltage).toBeLessThan(good.voltage);
    expect(bad.temperatureC).toBeGreaterThan(good.temperatureC);
    expect(batteryTerminals(700, 50, -30, 60).voltage).toBeGreaterThan(rest.voltage);
  });
});
