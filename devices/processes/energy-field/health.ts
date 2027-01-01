/**
 * The batteries' monitor (iot AGENTS_TO_DO.md 2026-12-31): how worn each storage unit is, from what every unit reports -
 * its power and its state of charge. Pure functions; process.ts keeps the counters (the table `battery_health`).
 *
 *  - full cycles: the energy given / the nameplate, plus the ones before the monitor (`cyclesBefore`);
 *  - the capacity and the round-trip efficiency measured: charging takes C / e kWh per 100 %, discharging gives C x e -
 *    so C is their geometric mean and e x e their ratio, with no nameplate in it;
 *  - the forecast: the capacity falls evenly to `endOfLifePct` over the rated cycles, at the cycles a day of now. The
 *    calendar ageing is not counted - it is an upper bound.
 */

/** The energy moved one way and the state of charge it changed. */
export interface Moved { kwh: number; pct: number }
export interface UnitCounters {
  since: number;
  chargedKwh: number;
  dischargedKwh: number;
  charge: Moved;
  discharge: Moved;
}
export interface HealthConfig { endOfLifePct: number; capacityGapPct: number; efficiencyGapPct: number; maxTemperatureC: number }
export interface HealthUnit { capacityKwh: number; ratedCycles?: number; cyclesBefore?: number }
export interface Health {
  cycles: number;
  ratedCycles: number;
  cyclesPerDay: number | null;
  capacityPct: number | null; // measured / nameplate
  efficiencyPct: number | null; // there and back
  measuredPct: number; // how much of the first measurement is done, 100 - there is one
  yearsLeft: number | null;
}

export const HEALTH_DEFAULTS: HealthConfig = { endOfLifePct: 70, capacityGapPct: 10, efficiencyGapPct: 4, maxTemperatureC: 45 };
export const RATED_CYCLES = 6000;
// a measurement needs this much of charge moved each way; over the window the older half counts half - it follows the ageing
const MEASURE_PCT = 25;
const WINDOW_PCT = 400;
// under this power the auxiliaries and the rounding are most of what is seen
const MIN_KW = 0.3;
const DAY_MS = 86_400_000;
const RATE_FROM_DAYS = 3;

export const newCounters = (now: number): UnitCounters => ({ since: now, chargedKwh: 0, dischargedKwh: 0, charge: { kwh: 0, pct: 0 }, discharge: { kwh: 0, pct: 0 } });

/** One interval counted: `kw` (+ discharge / - charge), the state of charge before and after it (null - not known). */
export function count(c: UnitCounters, kw: number, hours: number, before: number | null, after: number | null): UnitCounters {
  const kwh = Math.abs(kw) * hours;
  if (!(kwh > 0)) return c;
  const out = kw > 0;
  const next = { ...c, ...(out ? { dischargedKwh: c.dischargedKwh + kwh } : { chargedKwh: c.chargedKwh + kwh }) };
  if (before === null || after === null || Math.abs(kw) < MIN_KW) return next;
  const m = out ? c.discharge : c.charge;
  const moved = { kwh: m.kwh + kwh, pct: m.pct + (out ? before - after : after - before) };
  const k = moved.pct > WINDOW_PCT ? 0.5 : 1;
  return { ...next, [out ? "discharge" : "charge"]: { kwh: moved.kwh * k, pct: moved.pct * k } };
}

export function healthOf(c: UnitCounters, unit: HealthUnit, h: HealthConfig, now: number): Health {
  const ratedCycles = unit.ratedCycles ?? RATED_CYCLES;
  const own = c.dischargedKwh / unit.capacityKwh;
  const days = (now - c.since) / DAY_MS;
  const cyclesPerDay = days >= RATE_FROM_DAYS ? own / days : null;
  const done = Math.min(c.charge.pct, c.discharge.pct) / MEASURE_PCT;
  let capacityPct: number | null = null;
  let efficiencyPct: number | null = null;
  if (done >= 1 && c.charge.kwh > 0 && c.discharge.kwh > 0) {
    const perPctIn = c.charge.kwh / c.charge.pct;
    const perPctOut = c.discharge.kwh / c.discharge.pct;
    capacityPct = ((Math.sqrt(perPctIn * perPctOut) * 100) / unit.capacityKwh) * 100;
    efficiencyPct = Math.min(100, (perPctOut / perPctIn) * 100);
  }
  const cycles = (unit.cyclesBefore ?? 0) + own;
  // what is left: by the measured capacity when there is one, else by the cycles made
  const fade = (100 - h.endOfLifePct) / ratedCycles; // points of capacity a cycle takes
  const cyclesLeft = Math.max(0, Math.min(ratedCycles - cycles, capacityPct === null ? Infinity : (Math.min(100, capacityPct) - h.endOfLifePct) / fade));
  return {
    cycles,
    ratedCycles,
    cyclesPerDay,
    capacityPct,
    efficiencyPct,
    measuredPct: Math.max(0, Math.min(100, done * 100)),
    yearsLeft: cyclesPerDay !== null && cyclesPerDay > 0 ? cyclesLeft / cyclesPerDay / 365 : null,
  };
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export type HealthIssue = "worn" | "weaker" | "losses" | "hot";
/** What is wrong with a unit: worn out by itself, or worse than the others' median (three units or more to compare). */
export function issuesOf(i: number, units: (Health & { temperatureC: number | null })[], h: HealthConfig): HealthIssue[] {
  const me = units[i];
  const others = (key: "capacityPct" | "efficiencyPct") => units.filter((_, k) => k !== i).map((u) => u[key]).filter((x): x is number => x !== null);
  const under = (key: "capacityPct" | "efficiencyPct", gap: number) => {
    const rest = others(key);
    return me[key] !== null && rest.length >= 2 && median(rest) - me[key]! >= gap;
  };
  const out: HealthIssue[] = [];
  if (me.capacityPct !== null && me.capacityPct <= h.endOfLifePct) out.push("worn");
  else if (under("capacityPct", h.capacityGapPct)) out.push("weaker");
  if (under("efficiencyPct", h.efficiencyGapPct)) out.push("losses");
  if (me.temperatureC !== null && me.temperatureC >= h.maxTemperatureC) out.push("hot");
  return out;
}

// --- how the units share the work -------------------------------------------

export const BATTERY_USES = ["balanced", "evenWear", "spareWeak", "weakFirst"] as const;
export type BatteryUse = (typeof BATTERY_USES)[number];

// the most a strategy leans on a unit against an equal one: x4 / x0.25
const LEAN = 4;
// evenWear leans fully from this difference of the wear (a share of the rated cycles)
const WEAR_SPAN = 0.05;
// spareWeak / weakFirst lean fully from this difference of the capacity, points
const CAPACITY_SPAN = 5;

/** Each unit's weight in the array's split (model.ts `splitBattery`, over its `loadShare`); 1 - as an equal unit. */
export function useWeights(use: BatteryUse, units: Health[]): number[] {
  const lean = (score: number) => LEAN ** Math.max(-1, Math.min(1, score));
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  if (use === "balanced" || !units.length) return units.map(() => 1);
  if (use === "evenWear") {
    const wear = units.map((u) => u.cycles / u.ratedCycles);
    return wear.map((w) => lean((mean(wear) - w) / WEAR_SPAN));
  }
  // by the measured capacity; not all measured yet - by the wear, the same direction
  const measured = units.every((u) => u.capacityPct !== null);
  const strength = units.map((u) => (measured ? u.capacityPct! : 100 - (u.cycles / u.ratedCycles) * 30));
  const sign = use === "spareWeak" ? 1 : -1;
  return strength.map((x) => lean((sign * (x - mean(strength))) / CAPACITY_SPAN));
}
