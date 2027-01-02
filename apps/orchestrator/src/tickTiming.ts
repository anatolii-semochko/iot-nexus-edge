// The tick's timing from .env, as pure functions (config.ts reads the environment).

export const TICK_DEFAULT_MS = 1000;
export const TICK_MIN_MS = 500;
export const TICK_MAX_MS = 5000;
// the part of the tick its runners may take - the rest is for the process list and the heartbeats
const BUDGET_SHARE = 0.85;

/** The tick's period: unset or not a number - the default; outside the limits - the nearest limit. */
export function tickIntervalOf(raw: string | undefined): number {
  const value = Number(raw);
  if (!raw?.trim() || !Number.isFinite(value)) return TICK_DEFAULT_MS;
  return Math.round(Math.min(TICK_MAX_MS, Math.max(TICK_MIN_MS, value)));
}

/** How long a tick waits for its runners: 85 % of the tick; a value set by hand can only shorten it. */
export function tickBudgetOf(raw: string | undefined, intervalMs: number): number {
  const share = Math.round(intervalMs * BUDGET_SHARE);
  const value = Number(raw);
  return raw?.trim() && Number.isFinite(value) && value > 0 ? Math.min(share, value) : share;
}
