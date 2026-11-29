/**
 * The CNC operator (iot AGENTS_TO_DO.md 2026-11-26, step A4): the machines wait for him (model.ts). Free, he
 * takes the machine waiting longest: a blank from its bin first (if it gets one - its next is a cycle), then
 * at the machine the finished part out, the blank in - the cycle starts as he closes the door; the part to the
 * finished parts' tray; the green button pressed - the cycle starts then (2026-11-29, the units' action panels). A setup or a tool's change - he stays at the machine till it ends. His places, his pace
 * and his steps' times - the config's `operator` (the defaults below - the demo shop's room).
 */
import { Script, dueEffects, newPerson, prunePlan, type Person, type PersonSpec } from "../../lib/person.ts";
import { blankTaken, machineAttend, machineStart, machineUnload, needsOperator, type Job, type Machine } from "./model.ts";

export interface OperatorSpec extends PersonSpec {
  // each machine's place, the blanks' bin's and the finished parts' tray's
  machines: string[];
  bin: string;
  tray: string;
  // the steps, s: a blank taken from the bin, the swap at the machine, the part put into the tray
  fetchS: number;
  swapS: number;
  putS: number;
  // the green button pressed (the blank clamped, the door closed - the cycle starts then), s
  pressS?: number;
}

// the demo shop's CNC room (the floor's metres; the 3D scene's worker places at the figures' scale 0.4)
export const OPERATOR: OperatorSpec = {
  speedKmh: 4,
  places: { cnc1: [-8.26, -3.48], cnc2: [-3.19, -3.48] },
  machines: ["cnc1", "cnc2"],
  bin: "cnc2",
  tray: "cnc1",
  lookS: 1,
  turnS: 1,
  fetchS: 1,
  swapS: 4,
  putS: 1,
  pressS: 1,
};

export type OperatorEffect =
  | { kind: "taken"; k: number }
  | { kind: "start"; k: number }
  | { kind: "unload"; k: number }
  | { kind: "attend"; k: number }
  | { kind: "tray" }
  | { kind: "press"; k: number };

export type Operator = Person<OperatorEffect>;

export const newOperator = (spec: OperatorSpec): Operator => newPerson(spec.tray, "parts");

/** The effects due by `now` applied (each at its own time - `now` minus it, the step's clock gone on); returns
 * the parts put into the tray. */
export function applyOperator(op: Operator, machines: Machine[], jobs: Job[], now: number, onPress?: (k: number, at: number) => void): number {
  let tray = 0;
  for (const { at, effect: e } of dueEffects(op, now)) {
    const elapsedS = Math.max(0, (now - at) / 1000);
    if (e.kind === "tray") tray += 1;
    else if (e.kind === "press") onPress?.(e.k, at);
    else {
      const m = machines[e.k];
      if (!m) continue;
      if (e.kind === "taken") blankTaken(m);
      else if (e.kind === "start") machineStart(m, jobs, elapsedS);
      else if (e.kind === "unload") machineUnload(m);
      else machineAttend(m, elapsedS);
    }
  }
  return tray;
}

/** Free (his script done) - the next machine's task planned from `now`. */
export function planOperator(spec: OperatorSpec, op: Operator, machines: Machine[], now: number) {
  prunePlan(op, now);
  if (op.until > now || op.effects.length) return;
  const k = machines
    .map((m, i) => ({ m, i }))
    .filter((x) => needsOperator(x.m))
    .sort((a, z) => z.m.waitS - a.m.waitS)[0]?.i;
  if (k === undefined) return;
  const m = machines[k];
  const place = spec.machines[k] ?? spec.machines[spec.machines.length - 1];
  const s = new Script(spec, op, now);
  m.served = true;
  if (m.state === "setup" || m.state === "alarm") {
    // a setup / a tool's change: at the machine till it ends
    const leftS = m.state === "setup" ? m.setupLeftS : m.alarmLeftS;
    s.walk(place).effect({ kind: "attend", k }).stay(Math.max(0, leftS), "cnc", null, k);
    return;
  }
  const blank = m.next === "run" && m.blanks > 0;
  if (blank) s.walk(spec.bin).take("blank", "bin", "blanks", spec.fetchS).effect({ kind: "taken", k });
  s.walk(place).stay(spec.lookS, "cnc", null, k);
  const window = `window:${k}`;
  if (m.hasPart && blank) {
    // the blank in, the part out
    s.stay(spec.swapS / 2, "cnc", { item: "blank", from: "hands", to: window }, k);
    s.carry = null;
    s.stay(spec.swapS / 2, "cnc", { item: "part", from: window, to: "hands" }, k);
    s.carry = "part";
    s.stay(spec.pressS ?? 1, "cnc", null, k).effect({ kind: "press", k }).effect({ kind: "start", k });
  } else if (m.hasPart) {
    s.stay(spec.swapS / 2, "cnc", { item: "part", from: window, to: "hands" }, k);
    s.carry = "part";
    s.effect({ kind: "unload", k });
  } else if (blank) {
    s.stay(spec.swapS / 2, "cnc", { item: "blank", from: "hands", to: window }, k);
    s.carry = null;
    s.stay(spec.pressS ?? 1, "cnc", null, k).effect({ kind: "press", k }).effect({ kind: "start", k });
  }
  if (s.carry === "part") s.walk(spec.tray).put("tray", "parts", spec.putS).effect({ kind: "tray" });
}
