import { describe, expect, it } from "vitest";
import { ovenTick, takeOut, type Oven, type OvenSpec } from "./model.ts";

const spec: OvenSpec = {
  setpointC: 82,
  tolC: 4,
  heaterKw: 18,
  capacityKwhK: 0.12,
  lossKwK: 0.09,
  doorLossKwh: 0.6,
  partsKwh: 1.2,
  dryMin: 20,
  capacity: 2,
  readyBelowK: 6,
  ambientC: 18,
};

describe("the drying oven's model", () => {
  it("heats up and holds its band", () => {
    const o: Oven = { tempC: 18, heating: false, drying: [], queue: [] };
    for (let k = 0; k < 360; k++) ovenTick(spec, o, k * 10_000, 10);
    expect(o.tempC).toBeGreaterThan(78);
    expect(o.tempC).toBeLessThan(86);
  });

  it("dries the queued batches, two at a time", () => {
    const o: Oven = { tempC: 82, heating: false, drying: [], queue: ["L-0001", "L-0002", "L-0003"] };
    const done: string[] = [];
    for (let k = 0; k < 6 * 60 * 6; k++) done.push(...ovenTick(spec, o, k * 10_000, 10).map((b) => b.id));
    expect(done).toEqual(["L-0001", "L-0002", "L-0003"]);
    expect(o.drying.length).toBe(0);
  });

  it("the drying counts with the door closed only; a held batch waits for the person, its place taken", () => {
    const s = { ...spec, capacity: 1, dryMin: 1, readyBelowK: 100 };
    const o: Oven = { tempC: s.setpointC, heating: false, drying: [], queue: ["L-1", "L-2"] };
    ovenTick(s, o, 0, 30, false, true);
    expect(o.drying[0].dryS).toBe(0);
    for (let k = 0; k < 3; k++) ovenTick(s, o, 0, 30, true, true);
    expect(o.out?.map((b) => b.id)).toEqual(["L-1"]);
    // full - the next one waits in the queue till the dried one is taken out
    expect(o.queue).toEqual(["L-2"]);
    expect(takeOut(o, ["L-1"]).length).toBe(1);
    ovenTick(s, o, 0, 1, true, true);
    expect(o.drying.map((b) => b.id)).toEqual(["L-2"]);
  });
});


describe("an outside controller (a PLC)", () => {
  it("takes the heater's state from it instead of the band", () => {
    const cold: Oven = { tempC: 60, heating: false, drying: [], queue: [] };
    ovenTick(spec, cold, 0, 10, true, false, false);
    expect(cold.heating).toBe(false); // the band would heat at 60 C - the PLC says off
    const hot: Oven = { tempC: 90, heating: false, drying: [], queue: [] };
    ovenTick(spec, hot, 0, 10, true, false, true);
    expect(hot.heating).toBe(true);
  });
});
