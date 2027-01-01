// The notifications' rules without the database (docs/NOTIFICATIONS.md): who is told what and when. What keeps them from
// becoming noise is here - a problem has to last, the same one coming back within SETTLE_MIN is not a new one, several go
// in one message, messages to one person keep GAP_MIN between them, the quiet hours hold what can wait.

/** Cleared this long - it is over; back sooner - the same problem. */
export const SETTLE_MIN = 15;
/** Between two messages to one person. */
export const GAP_MIN = 5;
/** A failed delivery is tried again after these, minutes; then it is given up. */
export const RETRY_MIN = [1, 5, 15, 60, 180, 360];

export type Level = "warning" | "error";

export interface PersonSettings {
  enabled: boolean;
  email: boolean;
  telegram: boolean;
  // "error" - the problems only, "warning" - what needs attention too
  level: Level;
  // the units (dnpInstances.ts) told about; null - every one the person sees
  objects: string[] | null;
  // a problem is told once it lasts this long
  holdMin: number;
  quiet: { from: string; to: string; errorsToo: boolean } | null;
  // told when it is over
  over: boolean;
  // the day's summary at this local time
  digestAt: string | null;
}

export const DEFAULT_PERSON: PersonSettings = {
  enabled: false,
  email: true,
  telegram: true,
  level: "error",
  objects: null,
  holdMin: 5,
  quiet: { from: "22:00", to: "07:00", errorsToo: false },
  over: true,
  digestAt: null,
};

export interface Incident {
  id: number;
  process_id: number;
  type: Level;
  code: string;
  text: string;
  i18n: { ns?: string; template: string; params?: Record<string, string | number | null> } | null;
  opened_at: Date;
  since: Date;
  cleared_at: Date | null;
  taken_by: number | null;
  taken_at: Date | null;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_HOLD_MIN = 24 * 60;

/** What is wrong with a person's settings (null - nothing). */
export function personProblem(s: unknown): string | null {
  const x = s as Partial<PersonSettings> | null;
  if (!x || typeof x !== "object") return "settings are expected";
  for (const f of ["enabled", "email", "telegram", "over"] as const) if (typeof x[f] !== "boolean") return `${f}: true or false`;
  if (x.level !== "warning" && x.level !== "error") return "level: warning or error";
  if (x.objects !== null && !(Array.isArray(x.objects) && x.objects.every((o) => typeof o === "string"))) return "objects: a list, or null for all";
  if (!Number.isInteger(x.holdMin) || x.holdMin! < 0 || x.holdMin! > MAX_HOLD_MIN) return `holdMin: 0-${MAX_HOLD_MIN}`;
  if (x.quiet !== null && !(x.quiet && HHMM.test(x.quiet.from) && HHMM.test(x.quiet.to) && typeof x.quiet.errorsToo === "boolean")) return "quiet: from and to, HH:MM";
  if (x.digestAt !== null && !HHMM.test(String(x.digestAt))) return "digestAt: HH:MM";
  return null;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Whether the local time `now` is within the quiet hours (over midnight too; from = to - never). */
export function isQuiet(quiet: PersonSettings["quiet"], now: Date): boolean {
  if (!quiet) return false;
  const [from, to, at] = [minutes(quiet.from), minutes(quiet.to), now.getHours() * 60 + now.getMinutes()];
  return from <= to ? at >= from && at < to : at >= from || at < to;
}

const passes = (level: Level, type: Level) => level === "warning" || type === "error";
const minutesSince = (at: Date, now: Date) => (now.getTime() - at.getTime()) / 60_000;

/** "<incident>:<event>" - what one recipient was told already, and when. */
export type Told = Map<string, Date>;

export interface Plan {
  opened: Incident[];
  over: Incident[];
}

/**
 * What a person is told now. `incidents` - only those they may see; `lastAt` - their last message.
 */
export function planPerson(p: { settings: PersonSettings; incidents: Incident[]; unitOf: (i: Incident) => string | null; told: Told; lastAt: Date | null; now: Date }): Plan {
  const { settings: s, told, now } = p;
  const nothing = { opened: [], over: [] };
  if (!s.enabled || (p.lastAt && minutesSince(p.lastAt, now) < GAP_MIN)) return nothing;
  const quiet = isQuiet(s.quiet, now);
  const wanted = (i: Incident) => passes(s.level, i.type) && (s.objects === null || s.objects.includes(p.unitOf(i) ?? ""));
  return {
    opened: p.incidents.filter(
      (i) => wanted(i) && !i.cleared_at && i.taken_by === null && !told.has(`${i.id}:opened`) && minutesSince(i.since, now) >= s.holdMin && (!quiet || (i.type === "error" && s.quiet!.errorsToo)),
    ),
    // only those they were told of; a good news never wakes anyone
    over: quiet || !s.over ? [] : p.incidents.filter((i) => isOver(i, now) && (told.has(`${i.id}:opened`) || told.has(`${i.id}:escalated`)) && !told.has(`${i.id}:over`)),
  };
}

export const isOver = (i: Incident, now: Date) => i.cleared_at !== null && minutesSince(i.cleared_at, now) >= SETTLE_MIN;

/** The problems nobody reacted to: told to someone `afterMin` ago, still there, not taken. `firstTold` - by incident. */
export function planEscalation(incidents: Incident[], firstTold: Map<number, Date>, told: Told, afterMin: number, now: Date): Incident[] {
  return incidents.filter((i) => {
    const at = firstTold.get(i.id);
    return i.type === "error" && !i.cleared_at && i.taken_by === null && at !== undefined && minutesSince(at, now) >= afterMin && !told.has(`${i.id}:escalated`);
  });
}

export interface WebhookSettings {
  url: string;
  level: Level;
  holdMin: number;
}

export type WebhookEvent = "opened" | "taken" | "over";

/** What a webhook is told now: a system reads it - each event by itself, no quiet hours. */
export function planWebhook(s: WebhookSettings, incidents: Incident[], told: Told, now: Date): { event: WebhookEvent; incident: Incident }[] {
  const out: { event: WebhookEvent; incident: Incident }[] = [];
  for (const i of incidents.filter((x) => passes(s.level, x.type))) {
    const opened = told.has(`${i.id}:opened`);
    if (!opened && !i.cleared_at && minutesSince(i.since, now) >= s.holdMin) out.push({ event: "opened", incident: i });
    if (opened && i.taken_by !== null && !told.has(`${i.id}:taken`)) out.push({ event: "taken", incident: i });
    if (opened && isOver(i, now) && !told.has(`${i.id}:over`)) out.push({ event: "over", incident: i });
  }
  return out;
}

/** When a failed delivery is tried again (null - given up). */
export function retryAt(attempts: number, now: Date, afterSeconds?: number): Date | null {
  const pause = RETRY_MIN[attempts - 1];
  return pause === undefined ? null : new Date(now.getTime() + Math.max(pause * 60_000, (afterSeconds ?? 0) * 1000));
}
