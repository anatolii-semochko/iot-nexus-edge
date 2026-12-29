// What an AI proposal stands on, and whether it still holds (iot
// AGENTS_TO_DO.md 2026-12-28). A proposal may wait for its person: by the time
// of the Accept the tank may be warm again. The system itself reads the
// readings the agent named - as it proposes and again as it is accepted; the
// agent's word on a value is never taken. Pure - the reading is proposals.ts's.

/** One reading named by an agent: a device's value or a process's live metric. */
export interface BasisInput {
  deviceId?: number;
  metric?: string;
  /** How far a number may move with the proposal still right (absolute; default - `config.ai.basisTolerancePercent`). */
  tolerance?: number;
}

export interface BasisReading {
  deviceId: number | null;
  metric: string | null;
  name: string;
  value: unknown;
  tolerance: number | null;
}

/** An active warning / error: the same one by its `key` - the text may carry a moving value. */
export interface BasisAlarm {
  key: string;
  text: string;
}

export interface ProposalBasis {
  /** The process's state then; null - a proposal about no process yet. */
  process: { status: string; alarms: BasisAlarm[] } | null;
  readings: BasisReading[];
}

export interface BasisChange {
  what: "status" | "alarm" | "reading";
  name: string;
  before: unknown;
  now: unknown;
}

/** The tolerance a number gets when the agent names none. */
export const defaultTolerance = (value: unknown, percent: number): number | null =>
  typeof value === "number" ? (Math.abs(value) * percent) / 100 : null;

const moved = (r: BasisReading, now: unknown): boolean => {
  if (now === null || now === undefined) return true; // no reading - nothing to stand on
  if (typeof r.value === "number" && typeof now === "number") return Math.abs(now - r.value) > (r.tolerance ?? 0) + 1e-9;
  return JSON.stringify(now) !== JSON.stringify(r.value);
};

/** What is different now. An alarm gone counts too - the proposal may have been about it. */
export function changesSince(basis: ProposalBasis | null, now: ProposalBasis): BasisChange[] {
  if (!basis) return [];
  const changes: BasisChange[] = [];
  if (basis.process && now.process) {
    if (basis.process.status !== now.process.status)
      changes.push({ what: "status", name: "status", before: basis.process.status, now: now.process.status });
    const missing = (from: BasisAlarm[], a: BasisAlarm) => !from.some((x) => x.key === a.key);
    for (const a of now.process.alarms) if (missing(basis.process.alarms, a)) changes.push({ what: "alarm", name: a.text, before: false, now: true });
    for (const a of basis.process.alarms) if (missing(now.process.alarms, a)) changes.push({ what: "alarm", name: a.text, before: true, now: false });
  }
  basis.readings.forEach((r, i) => {
    const value = now.readings[i]?.value ?? null;
    if (moved(r, value)) changes.push({ what: "reading", name: r.name, before: r.value, now: value });
  });
  return changes;
}
