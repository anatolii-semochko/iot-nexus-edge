import { can, principalOf, type Principal } from "../access/principal.js";
import { instanceUnits, type UnitMap } from "../dnpInstances.js";
import { config } from "../config.js";
import { pool } from "../db.js";
import type { Context, Place } from "./message.js";
import { DEFAULT_PERSON, type Incident, type PersonSettings } from "./rules.js";

// What the notifications read and write besides the channels: the system's own settings, the people, the problems.

const SETTINGS_KEY = "notify.settings";

export interface SystemSettings {
  // what the messages are signed with
  name: string;
  // this system's address as people open it (the messages' link); null - no link
  publicUrl: string | null;
  // a problem nobody took for so long goes to these people too; null - never
  escalate: { afterMin: number; to: number[] } | null;
}

export async function systemSettings(): Promise<SystemSettings> {
  const stored = (await pool.query<{ value: Partial<SystemSettings> }>("SELECT value FROM system_settings WHERE key = $1", [SETTINGS_KEY])).rows[0]?.value;
  return { name: config.notify.name, publicUrl: null, escalate: null, ...stored };
}

export async function saveSystemSettings(s: SystemSettings, userId: number): Promise<void> {
  await pool.query(
    `INSERT INTO system_settings (key, value, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify(s), userId],
  );
}

export interface Person {
  id: number;
  name: string;
  email: string | null;
  language: string;
  settings: PersonSettings;
  telegram_chat: string | null;
  telegram_name: string | null;
  digest_date: string | null;
  principal: Principal;
}

/** The active people (not the guest, not the services) with their settings; `id` - one of them. */
export async function people(id?: number): Promise<Person[]> {
  const { rows } = await pool.query<Omit<Person, "principal" | "settings"> & { settings: Partial<PersonSettings> | null }>(
    `SELECT u.id, COALESCE(u.display_name, u.username) AS name, u.email, COALESCE(u.language, $2) AS language, p.settings, p.telegram_chat, p.telegram_name, p.digest_date
     FROM users u LEFT JOIN notify_people p ON p.user_id = u.id
     WHERE u.active AND u.kind = 'person' AND ($1::int IS NULL OR u.id = $1) ORDER BY u.id`,
    [id ?? null, config.ui.languages[0] ?? "en"],
  );
  const out: Person[] = [];
  for (const r of rows) {
    const principal = await principalOf(r.id);
    if (principal && !principal.guest) out.push({ ...r, settings: { ...DEFAULT_PERSON, ...r.settings }, principal });
  }
  return out;
}

export const sees = (p: Principal, units: UnitMap, processId: number) => can(p, "processes.view", units.processUnit.get(processId) ?? null);
export const controls = (p: Principal, units: UnitMap, processId: number) => can(p, "processes.control", units.processUnit.get(processId) ?? null);

/** The problems not over for good yet. */
export const incidents = async (): Promise<Incident[]> => (await pool.query<Incident>("SELECT * FROM notify_incidents WHERE NOT closed ORDER BY id")).rows;

/** Someone takes the problems (or gives them back); how many changed. */
export async function takeIncidents(ids: number[], userId: number, take: boolean): Promise<number> {
  const done = take
    ? await pool.query("UPDATE notify_incidents SET taken_by = $2, taken_at = now() WHERE id = ANY($1) AND NOT closed AND taken_by IS NULL", [ids, userId])
    : await pool.query("UPDATE notify_incidents SET taken_by = NULL, taken_at = NULL WHERE id = ANY($1) AND NOT closed AND taken_by = $2", [ids, userId]);
  return done.rowCount ?? 0;
}

/** An object's name and place by a process of it. */
export async function places(): Promise<(processId: number) => Place> {
  const units = await instanceUnits();
  const { rows } = await pool.query<{ unit: string; place: string | null }>(
    `SELECT 'node:' || id AS unit, location AS place FROM nodes WHERE parent_id IS NULL AND location IS NOT NULL
     UNION ALL SELECT 'process:' || id, config->>'place' FROM processes WHERE config->>'place' IS NOT NULL`,
  );
  const placeOf = new Map(rows.map((r) => [r.unit, r.place]));
  return (processId) => {
    const unit = units.processUnit.get(processId) ?? "";
    return { name: units.units.get(unit)?.name ?? `#${processId}`, place: placeOf.get(unit) ?? null };
  };
}

export const contextOf = (lang: string, s: SystemSettings, placeOf: Context["placeOf"], now = new Date()): Context => ({ lang, now, system: s.name, publicUrl: s.publicUrl, placeOf });
