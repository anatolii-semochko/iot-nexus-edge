import { describe, expect, it } from "vitest";
import { deliver, machineStep, oee, sawStep, type Job, type Machine, type Material, type Saw, type ShopSpec } from "./model.ts";
import { OPERATOR, applyOperator, newOperator, planOperator } from "./operator.ts";

const spec: ShopSpec = { cutS: 45, kerfMm: 3, bufferMax: 12, toolLifeMin: 240, toolChangeMin: 8 };
const jobs: Job[] = [
  { program: "A-12", part: "Housing", material: "6061-60", blankMm: 85, qty: 4, cycleS: 380, setupMin: 25 },
  { program: "K-7", part: "Bracket", material: "6082-60x10", blankMm: 120, qty: 6, cycleS: 130, setupMin: 15 },
];
const machine = (name: string, job: number): Machine => ({
  name,
  state: "idle",
  job,
  done: 0,
  blanks: 0,
  cycleLeftS: 0,
  setupLeftS: 0,
  alarmLeftS: 0,
  toolLeftMin: 240,
  runS: 0,
  plannedS: 0,
  parts: 0,
  idealS: 0,
  hasPart: false,
  next: "run",
  attended: false,
  served: false,
  waitS: 0,
});

describe("the machining's model", () => {
  it("the saw feeds the machines, they finish their jobs and change over", () => {
    const stock: Material[] = [
      { key: "6061-60", name: "6061 Ø60", stockM: 10, minM: 5, lotM: 30 },
      { key: "6082-60x10", name: "6082 60x10", stockM: 10, minM: 5, lotM: 30 },
    ];
    const saw: Saw = { cutting: null, cutLeftS: 0, cuts: 0 };
    const ms = [machine("CNC 1", 0), machine("CNC 2", 1)];
    const op = newOperator(OPERATOR);
    let parts = 0;
    let tray = 0;
    for (let k = 0; k < 360 * 3; k++) {
      const now = (k + 1) * 10_000;
      sawStep(spec, saw, ms, jobs, stock, 10, true);
      for (const m of ms) parts += machineStep(spec, m, jobs, 10, true);
      tray += applyOperator(op, ms, jobs, now);
      planOperator(OPERATOR, op, ms, now);
    }
    // the operator carried the parts to the tray (the last ones may be on his way)
    expect(tray).toBeGreaterThan(parts - 3);
    expect(parts).toBeGreaterThan(10);
    expect(saw.cuts).toBeGreaterThanOrEqual(parts);
    // CNC 1 went past its 4 housings onto the brackets (the jobs in turn)
    expect(ms[0].parts).toBeGreaterThan(4);
    expect(stock[0].stockM).toBeLessThan(10);
    expect(oee(ms[0], 1)).toBeGreaterThan(0.2);
  });

  it("off the shift everything stops; the low stock is delivered", () => {
    const m = machine("CNC 1", 0);
    m.blanks = 3;
    expect(machineStep(spec, m, jobs, 10, false)).toBe(0);
    expect(m.state).toBe("off");
    const stock: Material[] = [{ key: "a", name: "a", stockM: 2, minM: 5, lotM: 30 }];
    expect(deliver(stock)).toEqual(["a"]);
    expect(stock[0].stockM).toBe(32);
  });

  it("a shortened config cuts the times already counting", () => {
    const m = machine("CNC 1", 0);
    m.state = "setup";
    m.attended = true;
    m.setupLeftS = 25 * 60;
    const fast = jobs.map((j) => ({ ...j, setupMin: 0.5 }));
    machineStep(spec, m, fast, 1, true);
    expect(m.setupLeftS).toBe(29);
  });

  it("a finished cycle waits for the operator: the part out, the blank in, then the next cycle", () => {
    const m = machine("CNC 1", 0);
    m.blanks = 2;
    const op = newOperator(OPERATOR);
    // idle with blanks - waits for him; the setup unattended stands still
    machineStep(spec, m, jobs, 1, true);
    expect(m.state).toBe("wait");
    planOperator(OPERATOR, op, [m], 0);
    expect(m.served).toBe(true);
    expect(op.plan.some((x) => x.move?.item === "blank" && x.move.to === "window:0")).toBe(true);
    // his whole task done - the cycle runs, the bin has one blank less
    applyOperator(op, [m], jobs, op.until);
    expect(m.state).toBe("run");
    expect(m.blanks).toBe(1);
    // the cycle's end - waits again, the part inside
    machineStep(spec, m, jobs, jobs[0].cycleS, true);
    expect(m.state).toBe("wait");
    expect(m.hasPart).toBe(true);
    const t = op.until + 1;
    planOperator(OPERATOR, op, [m], t);
    expect(op.plan.filter((x) => x.t0 >= t).some((x) => x.move?.to === "tray")).toBe(true);
    expect(applyOperator(op, [m], jobs, op.until)).toBe(1);
    expect(m.hasPart).toBe(false);
    expect(m.state).toBe("run");
  });

  it("a setup runs only while the operator attends it", () => {
    const m = machine("CNC 1", 0);
    m.state = "setup";
    m.setupLeftS = 60;
    machineStep(spec, m, jobs, 10, true);
    expect(m.setupLeftS).toBe(60);
    const op = newOperator(OPERATOR);
    planOperator(OPERATOR, op, [m], 0);
    applyOperator(op, [m], jobs, op.until);
    expect(m.attended).toBe(true);
    machineStep(spec, m, jobs, 60, true);
    expect(m.state).toBe("idle");
    expect(m.attended).toBe(false);
  });
});
