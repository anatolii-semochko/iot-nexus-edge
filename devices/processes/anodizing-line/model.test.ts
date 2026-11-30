import { describe, expect, it } from "vitest";
import { admits, bathStep, coatingUm, doneAt, emptyLine, hang, hoistPlan, lineStep, priceMode, takeOff, thermostat, unloadBar, type BathSpec, type LineSpec } from "./model.ts";
import { CREW, applyCrew, newCrew, planCrew } from "./crew.ts";

const bath = (role: BathSpec["role"], setpointC: number | null, heaterKw = 6, coolerKw = 0): BathSpec => ({
  nodeId: 1,
  name: role,
  role,
  volumeL: 800,
  setpointC,
  tolC: 2,
  heaterKw,
  coolerKw,
});

const spec: LineSpec = {
  baths: [bath("degrease", 60), bath("rinse", null, 0), bath("anodize", 20, 0, 25), bath("rinse", null, 0), bath("seal", 97)],
  recipe: [
    { bath: 0, minutes: 5 },
    { bath: 1, minutes: 1 },
    { bath: 2, minutes: 45 },
    { bath: 3, minutes: 1 },
    { bath: 4, minutes: 30 },
  ],
  pitchMm: 900,
  speedMmS: 250,
  liftS: 20,
  dripS: 10,
  leadS: 10,
  loadEveryMin: 12,
  barAreaDm2: 2000,
  partsPerBar: 40,
  densityAdm2: 1.5,
  ambientC: 18,
};

describe("the anodizing line's model", () => {
  it("the thermostat heats below its band and holds in it", () => {
    const b = bath("degrease", 60);
    expect(thermostat(b, 57, { heating: false, cooling: false }).heating).toBe(true);
    expect(thermostat(b, 59.5, { heating: true, cooling: false }).heating).toBe(true);
    expect(thermostat(b, 60.5, { heating: true, cooling: false }).heating).toBe(false);
  });

  it("a heated bath warms, a cooled one with the current's heat stays near its set point", () => {
    const hot = bathStep(bath("degrease", 60), 50, 1, true, false, 0, 18);
    expect(hot).toBeGreaterThan(50);
    let t = 20;
    const anodize = { ...bath("anodize", 20, 0, 60), volumeL: 3000 };
    let st = { heating: false, cooling: false };
    for (let k = 0; k < 600; k++) {
      st = thermostat(anodize, t, st);
      t = bathStep(anodize, t, 10 / 3600, st.heating, st.cooling, 40, 18);
    }
    expect(Math.abs(t - 20)).toBeLessThan(2);
  });

  it("the coating grows about 20 µm in 45 min at 1.5 A/dm²", () => {
    expect(coatingUm(1.5, 45)).toBeGreaterThan(18);
    expect(coatingUm(1.5, 45)).toBeLessThan(23);
  });

  it("the bars run through the recipe to the unload station", () => {
    const line = emptyLine();
    let now = 1_000_000_000_000;
    let finished = 0;
    for (let k = 0; k < 6 * 360; k++) {
      now += 10_000;
      finished += lineStep(spec, line, now, 10, () => {}).length;
    }
    // six hours - a bar every 12 min at most, each ~85 min through
    expect(finished).toBeGreaterThan(5);
    expect(line.done.parts).toBe(finished * 40);
    // the last unloading's moment - within the run (the panel's cart)
    expect(line.lastUnload).toBeGreaterThan(1_000_000_000_000);
    expect(line.lastUnload).toBeLessThanOrEqual(now);
    // never two bars in one bath
    const stations = line.bars.filter((b) => b.id !== line.hoist.carrying && b.step >= 0).map((b) => spec.recipe[b.step].bath);
    expect(new Set(stations).size).toBe(stations.length);
  });
  it("the hoist comes to a bar ahead of its time, waits over the bath, lifts it when the time is done", () => {
    const line = emptyLine();
    const t0 = 1_000_000_000;
    // one bar in the degrease bath (station 1), 5 min there; the hoist idle at the load station
    line.bars.push({ id: "L-0001", step: 0, inSince: t0, coatingUm: 0, ah: 0 });
    line.lastLoad = t0;
    let now = t0 + 5 * 60_000 - 20_000; // 20 s before the end: travel 3.6 s + lead 10 s not yet reached
    lineStep(spec, line, now, 1, () => {});
    expect(line.hoist.state).toBe("idle");
    now = t0 + 5 * 60_000 - 12_000; // within travel + lead - it goes
    lineStep(spec, line, now, 1, () => {});
    expect(line.hoist.state).toBe("to-pick");
    now += 5_000;
    lineStep(spec, line, now, 5, () => {});
    expect(line.hoist.state).toBe("wait");
    const plan = hoistPlan(spec, line, now);
    expect(plan.map((p) => p.state)).toEqual(["wait", "lift-up", "drip", "carry", "lift-down"]);
    expect(plan[0].endAt).toBe(doneAt(spec, line.bars[0]));
    // the carriage stands while it lifts, travels only in the carry
    expect(plan[1].fromMm).toBe(plan[1].toMm);
    expect(plan[3].toMm).toBe(2 * spec.pitchMm);
    now = doneAt(spec, line.bars[0]) + 1_000;
    lineStep(spec, line, now, 9, () => {});
    expect(line.hoist.state).toBe("lift-up");
  });
  it("by the price the band is used differently, never left: cheap - stored to its top, dear - its bottom", () => {
    expect(priceMode(0.1)).toBe("cheap");
    expect(priceMode(0.5)).toBe("normal");
    expect(priceMode(0.9)).toBe("dear");
    expect(priceMode(null)).toBe("normal");
    const b = bath("degrease", 60); // tolC 2 - the band 59..61
    for (const mode of ["cheap", "normal", "dear"] as const) {
      let t = 59.5;
      let st = { heating: false, cooling: false };
      let max = -Infinity;
      let min = Infinity;
      for (let k = 0; k < 2000; k++) {
        st = thermostat(b, t, st, mode);
        t = bathStep(b, t, 10 / 3600, st.heating, st.cooling, 0, 18);
        if (k > 200) {
          max = Math.max(max, t);
          min = Math.min(min, t);
        }
      }
      expect(min).toBeGreaterThan(58.8);
      expect(max).toBeLessThan(61.3);
      if (mode === "cheap") expect(max).toBeGreaterThan(60.6);
      if (mode === "dear") expect(max).toBeLessThan(59.6);
    }
  });

  it("no bar waits in a bath past its time: a new one starts only when the schedule keeps them all", () => {
    const line = emptyLine();
    let now = 1_000_000_000_000;
    let worst = 0;
    for (let k = 0; k < 6 * 360; k++) {
      now += 10_000;
      lineStep(spec, line, now, 10, () => {}, (bar, at) => {
        if (bar.step < 0) return;
        const role = spec.baths[spec.recipe[bar.step].bath].role;
        if (role !== "rinse") worst = Math.max(worst, (at - spec.liftS * 1000 - doneAt(spec, bar)) / 1000);
      });
    }
    // the step's clock (10 s) at most
    expect(worst).toBeLessThanOrEqual(10);
    // a bar in the anodize bath - another one waits (the anodize bath is the line's pace)
    const busy = emptyLine();
    const t0 = 1_000_000_000_000;
    busy.bars.push({ id: "L-0001", step: 2, inSince: t0, coatingUm: 0, ah: 0 });
    expect(admits(spec, busy, t0 + 60_000)).toBe(false);
    expect(admits(spec, busy, t0 + 43 * 60_000)).toBe(true);
  });

  it("a manned line: the bar the worker hung goes in, a finished one waits in the unload tray for him", () => {
    const manned: LineSpec = { ...spec, manned: true, recipe: spec.recipe.map((r) => ({ ...r, minutes: 0.5 })) };
    const line = emptyLine();
    let now = 1_000_000_000_000;
    lineStep(manned, line, now, 10, () => {});
    expect(line.hoist.state).toBe("idle");
    hang(line, now);
    for (let k = 0; k < 120 && !unloadBar(manned, line); k++) {
      now += 5_000;
      lineStep(manned, line, now, 5, () => {});
    }
    expect(unloadBar(manned, line)).not.toBeNull();
    expect(line.done.bars).toBe(0);
    expect(takeOff(manned, line, now)?.id).toBe("L-0001");
    expect(line.done.bars).toBe(1);
  });

  it("the line's worker: a load from the CNC's tray, the unload into the oven", () => {
    const manned: LineSpec = { ...spec, manned: true, loadEveryMin: 0 };
    const line = emptyLine();
    const crew = newCrew();
    const now = 1_000_000_000_000;
    // no parts in the CNC's tray - nothing
    planCrew(manned, CREW, crew, line, now, 3, true);
    expect(crew.worker.plan.length).toBe(0);
    planCrew(manned, CREW, crew, line, now, 40, true);
    // the parts leave the cart only after he looked at it - the bar hung after his turn
    const moves = crew.cart.plan.filter((x) => x.from !== x.to);
    // the cart takes the parts at the CNC room's door (2026-11-30)
    expect(moves.map((x) => x.to)).toEqual(["cnc", "load", "unload"]);
    applyCrew(manned, crew, line, crew.worker.until);
    expect(crew.lastFillAt).toBe(moves[0].t1);
    expect(line.bars[0].step).toBe(-1);
    // a finished bar in the unload tray: off onto the cart, into the oven
    line.bars = [{ id: "L-0009", step: manned.recipe.length, inSince: now, coatingUm: 0, ah: 0 }];
    const t = Math.max(crew.worker.until, crew.cart.until) + 1;
    planCrew(manned, CREW, crew, line, t, 0, true);
    applyCrew(manned, crew, line, crew.worker.until);
    expect(line.done.bars).toBe(1);
    expect(crew.ovenIn.map((x) => x.id)).toEqual(["L-0009"]);
    expect(crew.worker.at).toBe("oven");
  });
});
