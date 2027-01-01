import { gzipSync } from "node:zlib";

import { instanceUnits } from "../dnpInstances.js";
import { can, principalOf } from "../access/principal.js";
import { config } from "../config.js";
import { pool } from "../db.js";
import { logger } from "../logger.js";
import { giveProcessCommand, writeProcessConfig } from "../processWrites.js";
import { linkKinds, localObjects } from "./objects.js";
import { LINK_VERSION, type LinkChange, type LinkReport } from "./types.js";

// The reporting side of the link (docs/LINK.md): this system tells another one about its objects and applies the changes
// it answers with - when LINK_URL and LINK_TOKEN are set. It always calls itself, so its site opens no port. Without a
// connection it simply works on; the pauses grow up to `maxPauseMs`, the next report carries the state of then.
// The changes are made with the rights of the local account LINK_USER: what that person may not do here, the other side
// can't either; no LINK_USER - view only.

const TIMEOUT_MS = 30_000;
const KEEP_RESULTS_DAYS = 90;

async function localUser(): Promise<number | null> {
  if (!config.link.user) return null;
  const { rows } = await pool.query<{ id: number }>("SELECT id FROM users WHERE username = $1 AND active", [config.link.user]);
  return rows[0]?.id ?? null;
}

// the sections' stamps the person saw - without those the link itself wrote since (their own earlier changes)
async function stillSeen(processId: number, seen: Record<string, string | null> | undefined, userId: number): Promise<Record<string, string | null> | undefined> {
  if (!seen) return undefined;
  const stamps = (await pool.query<{ config_stamps: Record<string, { by: number | null }> }>("SELECT config_stamps FROM processes WHERE id = $1", [processId])).rows[0]?.config_stamps ?? {};
  return Object.fromEntries(Object.entries(seen).filter(([section]) => stamps[section]?.by !== userId));
}

async function apply(change: LinkChange, known: Set<number>): Promise<void> {
  const userId = await localUser();
  const principal = userId === null ? null : await principalOf(userId);
  // only the processes this system reports
  if (userId === null || !principal || !known.has(change.processId)) throw new Error("changes from the other side are not allowed here");
  const unit = (await instanceUnits()).processUnit.get(change.processId) ?? null;
  if (!can(principal, change.operation === "config" ? "processes.config" : "processes.control", unit)) throw new Error("changes of this kind are not allowed here");
  const { sections, seen, action, params } = change.payload;
  if (change.operation === "config") await writeProcessConfig(change.processId, sections ?? {}, await stillSeen(change.processId, seen, userId), userId, "link");
  else await giveProcessCommand(change.processId, String(action ?? ""), params ?? {}, userId, "link");
}

// a change that came before (its result was lost on the way) is answered again, never made twice
async function take(change: LinkChange, known: Set<number>): Promise<void> {
  const before = await pool.query("UPDATE link_results SET reported = false WHERE change_id = $1", [change.id]);
  if (before.rowCount) return;
  let error: string | null = null;
  try {
    await apply(change, known);
  } catch (err) {
    error = (err as Error).message;
  }
  await pool.query("INSERT INTO link_results (change_id, ok, error) VALUES ($1, $2, $3) ON CONFLICT (change_id) DO NOTHING", [change.id, error === null, error]);
}

/** One exchange; true - changes were made (their results are worth sending at once). */
async function exchange(): Promise<boolean> {
  const objects = (await Promise.all(linkKinds().map((k) => localObjects(k)))).flat().map(({ processId: _own, ...o }) => o);
  const results = (await pool.query<{ id: string; ok: boolean; error: string | null }>("SELECT change_id AS id, ok, error FROM link_results WHERE NOT reported LIMIT 200")).rows;
  const report: LinkReport = { version: LINK_VERSION, system: { name: config.link.name }, sentAt: new Date().toISOString(), objects, results };
  const res = await fetch(config.link.url!, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Content-Encoding": "gzip", Authorization: `Bearer ${config.link.token}` },
    body: new Uint8Array(gzipSync(JSON.stringify(report))),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`the other side answered ${res.status}`);
  const { changes } = (await res.json()) as { changes: LinkChange[] };
  if (results.length > 0) await pool.query("UPDATE link_results SET reported = true WHERE change_id = ANY($1)", [results.map((r) => r.id)]);
  const known = new Set(objects.flatMap((o) => o.data?.processes.map((p) => p.id) ?? []));
  for (const c of changes ?? []) await take(c, known);
  await pool.query("DELETE FROM link_results WHERE reported AND at < now() - make_interval(days => $1)", [KEEP_RESULTS_DAYS]);
  return (changes ?? []).length > 0;
}

export function startLinkSender(): void {
  if (!config.link.url || !config.link.token) return;
  let pause = config.link.intervalMs;
  let failed = false;
  const run = async () => {
    try {
      const changed = await exchange();
      if (failed) logger.info("the link to the other system is back");
      failed = false;
      pause = changed ? 1000 : config.link.intervalMs;
    } catch (err) {
      if (!failed) logger.warn({ err }, "the link to the other system is down - trying on");
      failed = true;
      pause = Math.min(config.link.maxPauseMs, Math.max(config.link.intervalMs, pause * 2));
    }
    setTimeout(() => void run(), pause);
  };
  setTimeout(() => void run(), 5000);
}
