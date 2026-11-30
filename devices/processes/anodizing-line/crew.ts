/**
 * The line's worker and its cart (iot AGENTS_TO_DO.md 2026-11-26, step A5 - the automation waits for a person):
 * a manned line's trays wait for him (model.ts `manned`). Free, he takes (the unload first - a bar there holds
 * the line back):
 *  - an unload: the finished bar in the unload tray and room in the oven - at the tray he looks at the parts,
 *    they leave the bar, he turns to the cart, they are on it; the cart with him to the oven, he looks at the
 *    cart, the parts leave it, he turns to the oven, they are in (the oven's batch - `ovenIn`), he closes its
 *    door; the cart back to its rest;
 *  - a load: the load tray empty, a bar's parts in the CNC's tray (`trayParts`) and the load interval over - the
 *    cart to the CNC room's door, the parts on it there (taken from the CNC's tray - `cartFilled`), the cart with him to the load
 *    tray, he looks at the cart, the parts leave it, he turns to the tray, they are on the bar, he hangs them
 *    (the hoist takes it after); the cart back.
 * Each step done - the panel's green button (the left post after the hang, the right one after the unload, the
 * oven's after its door closed; 2026-11-29): the automation goes on only then.
 * Each handover - the template of lib/person.ts (a look, a turn, ~1 s each - a visitor must see what happens).
 * The cart is planned the same way as a person (its places, its pace). The places - metres along the line from
 * the load tray (the trays at the line's pitch, the oven past the unload tray); the steps' times - the config's
 * `crew` (the defaults below).
 */
import { Script, dueEffects, newPerson, prunePlan, type Person, type PersonSpec } from "../../lib/person.ts";
import { hang, hungBar, takeOff, unloadBar, type Bar, type Line, type LineSpec } from "./model.ts";

export interface CrewSpec {
  speedKmh: number; // the worker's pace
  cartKmh: number; // the cart's
  lookS: number;
  turnS: number;
  hangS: number; // the parts hung on the bar
  closeS: number; // the oven's door closed
  ovenM: number; // the oven's place past the unload tray, m
  cncM: number; // the CNC room's door from the load tray, m (the cart takes the parts there - 2026-11-30)
  pressS?: number; // a panel's green button pressed (the bars hung / taken off, the oven's door closed), s
}

export const CREW: CrewSpec = { speedKmh: 4, cartKmh: 3.2, lookS: 1, turnS: 1, hangS: 3, closeS: 3, ovenM: 1.35, cncM: 2.7, pressS: 1 };

export type CrewEffect =
  | { kind: "cartFilled" }
  | { kind: "hung"; readyS: number }
  | { kind: "takenOff" }
  | { kind: "ovenIn"; closeS: number }
  // a panel's green button (lib/buttons.ts): the line's load / unload post, the oven
  | { kind: "press"; unit: "lineLoad" | "lineUnload" | "oven" };

export interface Crew {
  worker: Person<CrewEffect>;
  cart: Person<CrewEffect>;
  // the moments: the parts taken from the CNC's tray onto the cart (the machining process counts its tray by it)
  lastFillAt: number | null;
  // the bars put into the oven (the oven's process queues them) - the last ones
  ovenIn: { id: string; at: number; closedAt: number }[];
  // the bar taken off, on its way to the oven
  onCart: string | null;
}

const places = (spec: LineSpec, crew: CrewSpec): Record<string, [number, number]> => {
  const unload = ((spec.baths.length + 1) * spec.pitchMm) / 1000;
  return { load: [0, 0], cnc: [crew.cncM, 0], unload: [unload, 0], oven: [unload + crew.ovenM, 0] };
};

const personSpec = (spec: LineSpec, crew: CrewSpec, kmh: number): PersonSpec => ({
  speedKmh: kmh,
  places: places(spec, crew),
  lookS: crew.lookS,
  turnS: crew.turnS,
});

export const newCrew = (): Crew => ({
  worker: newPerson("load", "line"),
  cart: newPerson("unload", null),
  lastFillAt: null,
  ovenIn: [],
  onCart: null,
});

/** The effects due by `now` applied to the line; returns the bars taken off (finished). */
export function applyCrew(spec: LineSpec, crew: Crew, line: Line, now: number, onPress?: (unit: string, at: number) => void): Bar[] {
  const finished: Bar[] = [];
  const due = [...dueEffects(crew.worker, now), ...dueEffects(crew.cart, now)].sort((a, z) => a.at - z.at);
  for (const { at, effect: e } of due) {
    if (e.kind === "press") onPress?.(e.unit, at);
    else if (e.kind === "cartFilled") crew.lastFillAt = at;
    else if (e.kind === "hung") hang(line, at + e.readyS * 1000);
    else if (e.kind === "takenOff") {
      const bar = takeOff(spec, line, at);
      if (bar) {
        finished.push(bar);
        crew.onCart = bar.id;
      }
    } else if (crew.onCart) {
      crew.ovenIn = [...crew.ovenIn, { id: crew.onCart, at, closedAt: at + e.closeS * 1000 }].slice(-12);
      crew.onCart = null;
    }
  }
  return finished;
}

/** Free (both scripts done) - the next job planned from `now`. `trayParts` - the CNC's tray (null - not known:
 * no limit), `ovenRoom` - the oven takes a batch (null - no oven known: yes). */
export function planCrew(spec: LineSpec, cfg: CrewSpec, crew: Crew, line: Line, now: number, trayParts: number | null, ovenRoom: boolean | null) {
  const { worker, cart } = crew;
  prunePlan(worker, now);
  prunePlan(cart, now);
  if (worker.until > now || cart.until > now || worker.effects.length || cart.effects.length) return;
  const w = new Script<CrewEffect>(personSpec(spec, cfg, cfg.speedKmh), worker, now);
  const c = new Script<CrewEffect>(personSpec(spec, cfg, cfg.cartKmh), cart, now);
  if (unloadBar(spec, line) && ovenRoom !== false) {
    // the parts off the bar onto the cart (it rests by the unload tray)
    c.walk("unload");
    w.walk("unload");
    const meet = Math.max(w.t, c.t);
    w.until(meet, "line");
    c.until(meet, null);
    // the parts off the bar, his green button on the right post - the tray free for the next bar (2026-11-29)
    const press = cfg.pressS ?? 1;
    w.stay(cfg.lookS, "line").stay(press, "line").effect({ kind: "press", unit: "lineUnload" }).effect({ kind: "takenOff" }).stay(cfg.turnS, "cart");
    c.until(w.t, null);
    c.carry = "parts";
    // both to the oven; the parts into it, the door closed
    c.walk("oven");
    w.walk("oven");
    const there = Math.max(w.t, c.t);
    w.until(there, "cart");
    c.until(there, null);
    // the oven's door open as he comes (the oven's process - he faces the cart by it); the parts off the cart into
    // the oven (2026-11-30, the user: seen in it before the door closes), he turns to it, closes the door, presses
    // its green button - the drying starts then; the cart waits by him till all is done
    w.stay(cfg.lookS, "cart").effect({ kind: "ovenIn", closeS: cfg.turnS + cfg.closeS });
    c.until(w.t, null);
    c.carry = null;
    w.stay(cfg.turnS, "oven").stay(cfg.closeS, "oven").stay(press, "oven").effect({ kind: "press", unit: "oven" });
    c.until(w.t, null);
    c.walk("unload");
    return;
  }
  const loadDue = now - line.lastLoad >= spec.loadEveryMin * 60_000;
  if (!hungBar(line) && loadDue && (trayParts === null || trayParts >= spec.partsPerBar)) {
    // the cart to the CNC room's door (2026-11-30, the user), the parts onto it there (from the CNC's tray); the
    // cart and the worker to the load tray
    c.walk("cnc").effect({ kind: "cartFilled" });
    c.carry = "parts";
    c.stay(cfg.lookS, null);
    c.walk("load");
    w.walk("load");
    const meet = Math.max(w.t, c.t);
    w.until(meet, "cart");
    c.until(meet, null);
    w.stay(cfg.lookS, "cart");
    c.until(w.t, null);
    c.carry = null;
    // the parts on the bar as he turns to it; the hoist takes it once he hung them
    // hung, his green button on the left post - the hoist may take the bar (2026-11-29)
    const press = cfg.pressS ?? 1;
    w.stay(cfg.turnS, "line").effect({ kind: "hung", readyS: cfg.hangS + press }).stay(cfg.hangS + press, "line").effect({ kind: "press", unit: "lineLoad" });
    c.walk("unload");
  }
}
