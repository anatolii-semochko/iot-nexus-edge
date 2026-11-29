/**
 * A simulated person of a process (the metal shop's workers, iot AGENTS_TO_DO.md 2026-11-26, step A2): the
 * automation waits for a person's operation as in a real shop - a process plans what its person does next
 * (a script: the walks between the places, the stays turned to something, what is carried, a thing handed
 * over), the effects of each step (a machine started, a part put down) due at their times, applied by the
 * process as its clock reaches them. The plan goes to the process's metrics - the panel only draws it.
 *
 * A thing handed over (step A3, the user - a visitor must see what happens, not a blink): the person stands
 * turned to the source a while (`lookS`), the thing leaves it (into the hands, or gone - put on a cart, a
 * hanger), the person turns to the target a while (`turnS`), the thing is there.
 */

export type XY = [number, number];

export interface PersonSpec {
  speedKmh: number;
  // the places - the floor's metres
  places: Record<string, XY>;
  // the ways between the places (through the doors; none - straight from any to any): a walk goes the shortest
  // way along them, a segment each leg
  links?: [string, string][];
  // a handover's pauses, s
  lookS: number;
  turnS: number;
}

/** A thing's move during a segment: `item` from one point to another (the panel maps the points' keys - a bin,
 * the hands, a machine's window, a tray - to its picture's spots). */
export interface ItemMove {
  item: string;
  from: string;
  to: string;
}

/** One segment of the plan: a walk (`from` != `to`) or a stay at `to` turned to `face`; `carry` - what is in the
 * hands meanwhile; `move` - a thing moved (it is at `from` at t0, at `to` at t1); `unit` - the machine / unit the
 * person works at (its door, its light). */
export interface Seg {
  t0: number;
  t1: number;
  from: string;
  to: string;
  face: string | null;
  carry: string | null;
  move: ItemMove | null;
  unit: number | null;
}

export interface Effect<E> {
  at: number;
  effect: E;
}

export interface Person<E> {
  at: string;
  face: string | null;
  // busy till (ms) - the last scripted step's end
  until: number;
  plan: Seg[];
  effects: Effect<E>[];
}

export const newPerson = <E>(at: string, face: string | null = null): Person<E> => ({ at, face, until: 0, plan: [], effects: [] });

/** A walk's time, ms. */
export const walkMs = (spec: PersonSpec, a: string, b: string) => {
  const p = spec.places[a];
  const q = spec.places[b];
  if (!p || !q) return 0;
  return (Math.hypot(q[0] - p[0], q[1] - p[1]) / (spec.speedKmh / 3.6)) * 1000;
};

/** The shortest way from `a` to `b` along the links (the places passed, `b` last; no links - straight). */
export function route(spec: PersonSpec, a: string, b: string): string[] {
  if (a === b) return [];
  const links = spec.links ?? [];
  if (!links.length) return [b];
  const dist = new Map<string, number>([[a, 0]]);
  const prev = new Map<string, string>();
  const open = new Set<string>([a]);
  const len = (x: string, y: string) => {
    const p = spec.places[x];
    const q = spec.places[y];
    return p && q ? Math.hypot(q[0] - p[0], q[1] - p[1]) : Infinity;
  };
  while (open.size) {
    const x = [...open].sort((u, v) => (dist.get(u) ?? Infinity) - (dist.get(v) ?? Infinity))[0];
    open.delete(x);
    if (x === b) break;
    for (const [u, v] of links) {
      const y = u === x ? v : v === x ? u : null;
      if (y === null) continue;
      const d = (dist.get(x) ?? Infinity) + len(x, y);
      if (d < (dist.get(y) ?? Infinity)) {
        dist.set(y, d);
        prev.set(y, x);
        open.add(y);
      }
    }
  }
  if (!prev.has(b)) return [b];
  const way = [b];
  while (way[0] !== a) way.unshift(prev.get(way[0])!);
  return way.slice(1);
}

/** A script of the person's next steps from `t0` (its end - `person.until`). */
export class Script<E> {
  t: number;
  carry: string | null = null;
  private spec: PersonSpec;
  private person: Person<E>;
  constructor(spec: PersonSpec, person: Person<E>, t0: number) {
    this.spec = spec;
    this.person = person;
    this.t = Math.max(t0, person.until);
  }

  private push(ms: number, to: string, face: string | null, move: ItemMove | null = null, unit: number | null = null) {
    const p = this.person;
    if (ms <= 0 && p.at === to && !move) return;
    p.plan.push({ t0: this.t, t1: this.t + ms, from: p.at, to, face, carry: this.carry, move, unit });
    this.t += ms;
    p.at = to;
    p.face = face;
    p.until = this.t;
  }

  /** To a place (nothing if there) - the shortest way along the links, a segment each leg. */
  walk(to: string) {
    for (const p of route(this.spec, this.person.at, to)) this.push(walkMs(this.spec, this.person.at, p), p, null);
    return this;
  }

  /** A stay turned to `face` (a thing moved meanwhile - `move`). */
  stay(s: number, face: string | null, move: ItemMove | null = null, unit: number | null = null) {
    this.push(s * 1000, this.person.at, face, move, unit);
    return this;
  }

  /** Stays (turned to `face`) till `t` - another's arrival (nothing if past). */
  until(t: number, face: string | null) {
    if (t > this.t) this.push(t - this.t, this.person.at, face);
    return this;
  }

  /** A thing taken into the hands: turned to the source a while, then the thing moves into the hands. */
  take(item: string, from: string, face: string, s: number, unit: number | null = null) {
    this.stay(this.spec.lookS, face, null, unit);
    this.stay(s, face, { item, from, to: "hands" }, unit);
    this.carry = item;
    return this;
  }

  /** The thing in the hands put down: turned to the target a while, then it moves there. */
  put(to: string, face: string, s: number, unit: number | null = null) {
    const item = this.carry;
    if (!item) return this;
    this.stay(this.spec.turnS, face, null, unit);
    this.carry = null;
    this.stay(s, face, { item, from: "hands", to }, unit);
    return this;
  }

  /** An effect due now (the script's time). */
  effect(effect: E) {
    this.person.effects.push({ at: this.t, effect });
    return this;
  }
}

/** The effects due by `now` (in time order), taken out of the person's list. */
export function dueEffects<E>(person: Person<E>, now: number): Effect<E>[] {
  const due = person.effects.filter((e) => e.at <= now).sort((a, z) => a.at - z.at);
  person.effects = person.effects.filter((e) => e.at > now);
  return due;
}

/** The plan kept for the panel: the segments from `keepMs` back on. */
export function prunePlan(person: Person<unknown>, now: number, keepMs = 30_000) {
  person.plan = person.plan.filter((s) => s.t1 >= now - keepMs);
}

/** The person's metrics: where, the plan (rounded times). */
export const personMetrics = (person: Person<unknown>) => ({
  at: person.at,
  face: person.face,
  until: Math.round(person.until),
  plan: person.plan.map((s) => ({ ...s, t0: Math.round(s.t0), t1: Math.round(s.t1) })),
});

/** What the person does at `now` (the utilisation's popup, 2026-11-28 stage 3): "work" - staying at a place
 * (a look, a turn, a job), "walk" - between places, "idle" - nothing planned (waiting for a job). */
export type Activity = "work" | "walk" | "idle";

export function activityOf(person: Person<unknown>, now: number): Activity {
  const seg = person.plan.find((s) => s.t0 <= now && now < s.t1);
  if (!seg) return "idle";
  return seg.from !== seg.to ? "walk" : "work";
}

/** The person's time today by activity, s. */
export interface DayActivity {
  date: string;
  work: number;
  walk: number;
  idle: number;
}

/** `day` with `seconds` more of `activity` (a new day - from zero); `saved` - the metrics' last one (a restart). */
export function tallyActivity(day: DayActivity | null | undefined, date: string, activity: Activity, seconds: number): DayActivity {
  const d: DayActivity =
    day?.date === date ? { date, work: Number(day.work) || 0, walk: Number(day.walk) || 0, idle: Number(day.idle) || 0 } : { date, work: 0, walk: 0, idle: 0 };
  d[activity] += seconds;
  return d;
}

/** The activity as a number for its state series (work the highest). */
export const ACTIVITY_CODE: Record<Activity, number> = { work: 2, walk: 1, idle: 0 };
