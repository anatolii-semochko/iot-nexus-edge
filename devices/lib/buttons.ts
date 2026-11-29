/**
 * The units' action panels (iot AGENTS_TO_DO.md 2026-11-29, the user's mockup action-panels.png): each unit a
 * person serves has two buttons under its LCD -
 *  - green "done, go on": the worker confirms his part is done (the blank clamped, the bars hung, the bar's parts
 *    taken off, the oven's door closed) - the automation starts only then; it also clears an alarm stop;
 *  - red "alarm, stop": the unit stops where it is till the green one is pressed.
 * A process keeps the presses (the panel lights a pressed button a moment) and the units stopped; a person presses
 * them from the panel (the process's one-shot command `press` {unit, button}); a stop nobody clears is cleared by
 * the worker after `resetMin` (the demo never stays stopped).
 */

export type Button = "ok" | "stop";

export interface Press {
  unit: string;
  button: Button;
  at: number;
  by: "worker" | "person";
}

export interface Buttons {
  presses: Press[];
  // the units stopped (red pressed) - since when, ms
  stopped: Record<string, number>;
}

const KEPT = 12;

/** The buttons' state from the last metrics (`saved` - their `buttons`), or fresh. */
export const newButtons = (saved?: any): Buttons => ({
  presses: Array.isArray(saved?.presses) ? saved.presses.slice(-KEPT) : [],
  stopped: saved?.stopped && typeof saved.stopped === "object" ? { ...saved.stopped } : {},
});

/** A button pressed: green clears the unit's stop, red stops it. The worker's routine green (his step done) on a
 * stopped unit is not counted - an alarm stop is cleared by a person (or `resetStale`). */
export function press(b: Buttons, unit: string, button: Button, at: number, by: Press["by"] = "worker") {
  if (by === "worker" && button === "ok" && b.stopped[unit] !== undefined) return;
  b.presses = [...b.presses, { unit, button, at, by }].slice(-KEPT);
  if (button === "stop") b.stopped[unit] = b.stopped[unit] ?? at;
  else delete b.stopped[unit];
}

export const isStopped = (b: Buttons, unit: string) => b.stopped[unit] !== undefined;

/** The stops older than `resetMin` cleared by the worker (his green press). */
export function resetStale(b: Buttons, now: number, resetMin: number) {
  for (const [unit, since] of Object.entries(b.stopped))
    if (now - since >= resetMin * 60_000) {
      delete b.stopped[unit];
      press(b, unit, "ok", now);
    }
}

/** The process's pending `press` commands applied (`units` - the panels it has); each reported done. */
export async function pressCommands(apiClient: any, process: any, b: Buttons, units: string[], now: number) {
  for (const cmd of process.commands ?? []) {
    if (cmd.action !== "press") continue;
    const p = cmd.params ?? {};
    const ok = units.includes(p.unit) && (p.button === "ok" || p.button === "stop");
    if (ok) press(b, p.unit, p.button, now, "person");
    await apiClient.completeCommand(process.id, cmd.id, ok ? { ok: true } : { ok: false, error: `unknown unit or button: ${p.unit} ${p.button}` });
  }
}

/** The worker's green presses planned (his effects not due yet - `unitOf` names a press effect's unit, null - not
 * a press): the panel lights each at its time (the presses kept come with the tick after it - late). */
export const pressesAhead = <E>(effects: { at: number; effect: E }[], unitOf: (e: E) => string | null) =>
  effects.flatMap(({ at, effect }) => {
    const unit = unitOf(effect);
    return unit ? [{ unit, button: "ok" as Button, at }] : [];
  });
