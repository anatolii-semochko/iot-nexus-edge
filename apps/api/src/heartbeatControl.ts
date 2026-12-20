// Heartbeating (AGENTS.md's Heartbeating Control section) - config lives
// on each entity's own table (`heartbeat_control` jsonb column, migration
// ..._add-heartbeat-control-to-entities), this module is the cross-entity
// service layer: the mixed processes/devices/nodes list the "Heartbeating
// Control" process's UI panel reads, the update path for its user-editable
// warning/error thresholds, and the Redis-backed runtime on/off + last-seen
// state (config is Postgres/design-time, this is Redis/live - same split
// as everywhere else in this app).
//
// Real staleness *detection* (comparing last-seen against the configured
// thresholds and raising WEM) is NOT here - that's
// apps/orchestrator/src/processes/heartbeatControl.ts, since only the
// orchestrator's tick loop knows what "a tick" actually is. This module
// only stores/serves the raw ingredients.

import { pool } from "./db.js";
import { nodeLivenessOf } from "./deviceOperatingStates.js";
import { redis } from "./redis.js";

export type EntityType = "process" | "device" | "node";

const TABLE_BY_TYPE: Record<EntityType, string> = {
  process: "processes",
  device: "devices",
  node: "nodes",
};

export interface HeartbeatThreshold {
  numberSkippedTicks: number;
  level: number;
}

export interface HeartbeatControlConfig {
  // System-set (AGENTS.md) - never accepted from updateHeartbeatControl's
  // own body, only ever set by a migration/seed for a given entity.
  stoppable: boolean;
  warning: HeartbeatThreshold | null;
  error: HeartbeatThreshold | null;
}

export interface HeartbeatControlEntry {
  type: EntityType;
  id: number;
  name: string;
  heartbeatControl: HeartbeatControlConfig;
  // Live (Redis) - whether monitoring is currently paused. Always false
  // for a non-stoppable entity; the API refuses to ever set it true there.
  stopped: boolean;
  // Live (Redis) - only ever populated for processes today (the only
  // entity type with a real heartbeat producer so far - AGENTS.md).
  lastSeenAt: string | null;
  // AGENTS_TO_DO.md, 2026-08-16 - the panel's own row icon (Library
  // Catalog, joined by (kind, type_name) same as Devices/Nodes/Processes
  // already do individually) and its computed staleness, for the panel's
  // own status filter/row highlight - see computeStaleness below.
  iconPath: string | null;
  staleness: StalenessLevel;
}

/** An entity whose `heartbeat_control` column has never been written (or
 * was seeded as the column's own `DEFAULT '{}'::jsonb`) comes back from
 * Postgres as a genuinely empty object - `warning`/`error` are
 * `undefined`, not `null`, breaking this interface's own promise that
 * they're always one or the other (confirmed live: HeartbeatEditModal.jsx's
 * `value !== null` check treats `undefined` as "enabled", then crashes
 * reading `.numberSkippedTicks` off it - AGENTS_TO_DO.md 2026-08-26,
 * same root cause as dataLoggerControl.ts's own normalizer). Applied at
 * every read/write boundary below - `stoppable` defaults to `false`
 * (refuse-to-stop is the safer failure mode for a field that's supposed
 * to be system-set, never actually missing in practice). */
function normalizeHeartbeatControl(
  config: Partial<HeartbeatControlConfig> | null | undefined,
): HeartbeatControlConfig {
  return {
    stoppable: config?.stoppable ?? false,
    warning: config?.warning ?? null,
    error: config?.error ?? null,
  };
}

function stoppedKey(type: EntityType, id: number): string {
  return `heartbeat:${type}:${id}:stopped`;
}

function lastSeenKey(type: EntityType, id: number): string {
  return `heartbeat:${type}:${id}:lastSeen`;
}

function testSimulateFailureKey(processId: number): string {
  return `heartbeat:test:${processId}:simulateFailure`;
}

// Bespoke internal state for the "heartbeat-control-test" process kind
// only (AGENTS.md's Heartbeating Control section) - deliberately separate
// from `isMonitoringStopped`/`setMonitoringStopped` above, which pauses
// whether "Heartbeating Control" bothers *checking* an entity at all.
// This flag instead makes the test process's own orchestrator runner
// throw (a genuinely dead heartbeat, not a paused check) - confirmed with
// the user after an earlier draft wrongly reused the generic process
// ON/OFF status mechanism for this, which is a deliberately non-urgent,
// timer-only broadcast field and visibly lagged in the UI as a result.
export async function isTestSimulateFailure(processId: number): Promise<boolean> {
  return (await redis.get(testSimulateFailureKey(processId))) === "true";
}

export async function setTestSimulateFailure(processId: number, simulate: boolean): Promise<void> {
  if (simulate) {
    await redis.set(testSimulateFailureKey(processId), "true");
  } else {
    await redis.del(testSimulateFailureKey(processId));
  }
}

export async function isMonitoringStopped(type: EntityType, id: number): Promise<boolean> {
  return (await redis.get(stoppedKey(type, id))) === "true";
}

/** Rejects (throws) if the entity isn't `stoppable` - checked here, not just
 * trusted from the caller, since this is the one place that can actually
 * enforce it against the entity's own persisted config. */
export async function setMonitoringStopped(type: EntityType, id: number, stopped: boolean): Promise<void> {
  const { rows } = await pool.query<{ heartbeat_control: HeartbeatControlConfig }>(
    `SELECT heartbeat_control FROM ${TABLE_BY_TYPE[type]} WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw new NotFoundError();
  const config = normalizeHeartbeatControl(rows[0].heartbeat_control);
  if (!config.stoppable && stopped) throw new NotStoppableError();

  if (stopped) {
    await redis.set(stoppedKey(type, id), "true");
  } else {
    await redis.del(stoppedKey(type, id));
  }
}

async function getLastSeenAt(type: EntityType, id: number): Promise<string | null> {
  const raw = await redis.get(lastSeenKey(type, id));
  return raw ? new Date(Number(raw)).toISOString() : null;
}

/** Fleet-wide heartbeat touch for processes - called once per orchestrator
 * tick with every process id whose runner completed this tick *without
 * throwing* (AGENTS.md). Deliberately a plain last-write-wins timestamp,
 * not a TTL-expiring key - the configured thresholds are in "number of
 * skipped ticks", which can be a much longer window than any single fixed
 * TTL could represent for both the warning and error tier at once (see
 * apps/orchestrator/src/processes/heartbeatControl.ts, which reads this
 * value and does the actual threshold comparison itself). */
export async function touchHeartbeats(processIds: number[]): Promise<void> {
  if (processIds.length === 0) return;
  const now = String(Date.now());
  const pipeline = redis.pipeline();
  for (const id of processIds) {
    pipeline.set(lastSeenKey("process", id), now);
  }
  await pipeline.exec();
}

export async function getProcessLastSeenAt(processId: number): Promise<string | null> {
  return getLastSeenAt("process", processId);
}

/** The heartbeat state of many processes in one Redis round trip (GET /processes). */
export async function processHeartbeatMany(
  processIds: number[],
): Promise<Map<number, { stopped: boolean; lastSeenAt: string | null; testSimulateFailure: boolean }>> {
  const out = new Map<number, { stopped: boolean; lastSeenAt: string | null; testSimulateFailure: boolean }>();
  if (processIds.length === 0) return out;
  const keys = processIds.flatMap((id) => [stoppedKey("process", id), lastSeenKey("process", id), testSimulateFailureKey(id)]);
  const raw = await redis.mget(...keys);
  processIds.forEach((id, i) => {
    const [stopped, lastSeen, test] = raw.slice(i * 3, i * 3 + 3);
    out.set(id, {
      stopped: stopped === "true",
      lastSeenAt: lastSeen ? new Date(Number(lastSeen)).toISOString() : null,
      testSimulateFailure: test === "true",
    });
  });
  return out;
}

export async function getProcessHeartbeatStopped(processId: number): Promise<boolean> {
  return isMonitoringStopped("process", processId);
}

/** The node-side counterpart of touchHeartbeats above (AGENTS_TO_DO.md,
 * 2026-08-09 "НОДА КОНТРОЛЮ") - the first real heartbeat producer for a
 * node. Unlike a process (which self-reports "my own tick just ran"), a
 * physical node has no way to push into this API directly - its own
 * permanent process (apps/orchestrator/src/processes/controlNode.ts)
 * calls this once per tick, but only when that node's `Heartbeat` device
 * resource actually *changed* since the last tick (see that device
 * type's own contract.schema.ts for why a changed value, not just any
 * value, is what proves freshness against EdgeX's non-expiring CAN frame
 * cache).
 *
 * Also updates the legacy `nodes.last_heartbeat_at` column - present
 * since the original Node/Device scaffold and already rendered by
 * NodesList.jsx, but never written by anything until now (a real,
 * pre-existing gap, not introduced here) - a free correctness fix now
 * that a real producer exists, no separate migration needed since the
 * column already exists. */
export async function touchNodeHeartbeats(nodeIds: number[]): Promise<void> {
  if (nodeIds.length === 0) return;
  const now = String(Date.now());
  const pipeline = redis.pipeline();
  for (const id of nodeIds) {
    pipeline.set(lastSeenKey("node", id), now);
  }
  await pipeline.exec();
  await pool.query(
    `UPDATE nodes SET last_heartbeat_at = now() WHERE id = ANY($1::int[])`,
    [nodeIds],
  );
}

export async function getNodeLastSeenAt(nodeId: number): Promise<string | null> {
  return getLastSeenAt("node", nodeId);
}

/** stopped / last seen of many nodes in one MGET (GET /nodes, every orchestrator tick). */
export async function nodeHeartbeatMany(nodeIds: number[]): Promise<Map<number, { stopped: boolean; lastSeenAt: string | null }>> {
  const out = new Map<number, { stopped: boolean; lastSeenAt: string | null }>();
  if (nodeIds.length === 0) return out;
  const raw = await redis.mget(...nodeIds.flatMap((id) => [stoppedKey("node", id), lastSeenKey("node", id)]));
  nodeIds.forEach((id, i) => {
    const [stopped, lastSeen] = raw.slice(i * 2, i * 2 + 2);
    out.set(id, { stopped: stopped === "true", lastSeenAt: lastSeen ? new Date(Number(lastSeen)).toISOString() : null });
  });
  return out;
}

export async function getNodeHeartbeatStopped(nodeId: number): Promise<boolean> {
  return isMonitoringStopped("node", nodeId);
}

export type StalenessLevel = "ok" | "warning" | "error";

// Mirrors apps/orchestrator/src/tickInterval.ts's own constant - kept as a
// separate local copy rather than a cross-service import, same reasoning
// as that file's own header comment (a fixed platform interval, not meant
// to vary independently per service).
const TICK_INTERVAL_MS = 1000;

function skippedTicks(lastSeenAt: string | null): number | null {
  if (!lastSeenAt) return null;
  return Math.floor((Date.now() - new Date(lastSeenAt).getTime()) / TICK_INTERVAL_MS);
}

/** Request-time replica of apps/orchestrator/src/processes/heartbeatControl.ts's
 * own evaluate() (a single entity's own share of it) - needed so a live
 * request can expose a real staleness signal directly (AGENTS_TO_DO.md,
 * 2026-08-15: the orchestrator's own evaluate() only ever surfaces this as
 * WEM/critical/warning on the Heartbeating Control process's own row, never
 * writes anything back onto the monitored entity itself). Pure/sync - takes
 * whatever `stopped`/`lastSeenAt` values the caller already has from Redis,
 * rather than re-querying. Shared by `nodeHeartbeatStaleness` below (adds
 * the node-only `simulated` skip) and `listEntities` (the Heartbeating
 * Control panel's own per-row status, 2026-08-16) - process and device
 * entities have no `simulated` concept, so they call this directly. */
export function computeStaleness(
  config: HeartbeatControlConfig,
  stopped: boolean,
  lastSeenAt: string | null,
): StalenessLevel {
  const { stoppable, warning, error } = config;
  if (stoppable && stopped) return "ok";
  if (!warning && !error) return "ok";

  const ticks = skippedTicks(lastSeenAt);
  if (ticks === null) return "ok";

  if (error && ticks >= error.numberSkippedTicks) return "error";
  if (warning && ticks >= warning.numberSkippedTicks) return "warning";
  return "ok";
}

/** A node's staleness (PLAN_LIVENESS.md, 2026-12-20): drawn from its physical
 * devices' EdgeX OperatingStates (deviceOperatingStates.ts nodeLivenessOf) -
 * every device DOWN is the node lost, some of them degraded - not from a
 * heartbeat value a process touched. The timing lives at the device (its
 * heartbeat consumer time, the SDK's AllowedFails), so the node's
 * `heartbeat_control` only says whether and how loudly: `error` - report a lost
 * node, `warning` - a degraded one (a lost one too, when `error` is off). A
 * paused one, one with neither - ok. */
export function nodeHeartbeatStaleness(
  config: HeartbeatControlConfig,
  stopped: boolean,
  // a simulated node's played devices are already left out (routes/nodes.ts physicalDevicesOf)
  liveness: "ok" | "warning" | "error",
): StalenessLevel {
  const { stoppable, warning, error } = normalizeHeartbeatControl(config);
  if (stoppable && stopped) return "ok";
  if (liveness === "error") return error ? "error" : warning ? "warning" : "ok";
  if (liveness === "warning") return warning ? "warning" : "ok";
  return "ok";
}

// Which column on each entity's own table holds the "type name" the
// Library Catalog indexes icons by (same key routes/devices.ts and
// routes/library.ts's usedTypeNames() already join on, per kind) -
// `processes.kind`, `devices.type`, `nodes.type`.
const TYPE_COLUMN_BY_TYPE: Record<EntityType, string> = {
  process: "kind",
  device: "type",
  node: "type",
};

interface EntityRow {
  id: number;
  name: string;
  heartbeat_control: HeartbeatControlConfig;
  simulated: boolean;
  icon_path: string | null;
}

async function listEntities(type: EntityType): Promise<HeartbeatControlEntry[]> {
  const typeColumn = TYPE_COLUMN_BY_TYPE[type];
  // `simulated` only exists on `nodes` - selected as a literal `false` for
  // process/device so this stays one query shape across all three types.
  const { rows } = await pool.query<EntityRow>(
    `SELECT e.id, e.name, e.heartbeat_control,
       ${type === "node" ? "e.simulated" : "false"} AS simulated,
       li.icon_path
     FROM ${TABLE_BY_TYPE[type]} e
     LEFT JOIN library_items li ON li.type_name = e.${typeColumn} AND li.kind = $1
     ORDER BY e.name`,
    [type],
  );
  // a node's state - from its physical devices' EdgeX OperatingStates (nodeHeartbeatStaleness)
  const nodeDevices = new Map<number, string[]>();
  if (type === "node") {
    // the devices whose active registration is the physical one (routes/nodes.ts physicalDevicesOf)
    const devices = await pool.query<{ node_id: number; edgex_device_name: string }>(
      `SELECT d.node_id, d.edgex_device_name FROM devices d JOIN nodes n ON n.id = d.node_id
       WHERE d.backend = 'physical' AND d.edgex_device_name IS NOT NULL
         AND NOT (n.simulated AND d.edgex_device_name_simulated IS NOT NULL)`,
    );
    for (const d of devices.rows) nodeDevices.set(d.node_id, [...(nodeDevices.get(d.node_id) ?? []), d.edgex_device_name]);
  }
  return Promise.all(
    rows.map(async (row) => {
      const stopped = await isMonitoringStopped(type, row.id);
      // "device" has no real producer yet (AGENTS.md's Heartbeating
      // Control section) - "process" and "node" (2026-08-09, the
      // control-node's own Heartbeat device) both do.
      const lastSeenAt = type === "process" || type === "node" ? await getLastSeenAt(type, row.id) : null;
      const heartbeatControl = normalizeHeartbeatControl(row.heartbeat_control);
      return {
        type,
        id: row.id,
        name: row.name,
        heartbeatControl,
        stopped,
        lastSeenAt,
        iconPath: row.icon_path,
        staleness:
          type === "node"
            ? nodeHeartbeatStaleness(heartbeatControl, stopped, nodeLivenessOf(nodeDevices.get(row.id) ?? []).level)
            : computeStaleness(heartbeatControl, stopped, lastSeenAt),
      };
    }),
  );
}

/** The combined list the "Heartbeating Control" process's UI panel reads -
 * one row per monitored entity across all three types, sorted by name
 * (matching the panel's own default sort, confirmed with the user). */
export async function listHeartbeatControls(): Promise<HeartbeatControlEntry[]> {
  const [processes, devices, nodes] = await Promise.all([
    listEntities("process"),
    listEntities("device"),
    listEntities("node"),
  ]);
  return [...processes, ...devices, ...nodes].sort((a, b) => a.name.localeCompare(b.name));
}

export class NotFoundError extends Error {}
export class NotStoppableError extends Error {}

/** UI-driven - only `warning`/`error` are ever accepted here, `stoppable`
 * is never part of this body at all (AGENTS.md: "system-set, not
 * UI-configurable"). */
export async function updateHeartbeatControl(
  type: EntityType,
  id: number,
  patch: { warning: HeartbeatThreshold | null; error: HeartbeatThreshold | null },
): Promise<HeartbeatControlConfig> {
  const { rows } = await pool.query<{ heartbeat_control: HeartbeatControlConfig }>(
    `UPDATE ${TABLE_BY_TYPE[type]}
     SET heartbeat_control = heartbeat_control || $1::jsonb
     WHERE id = $2
     RETURNING heartbeat_control`,
    [JSON.stringify({ warning: patch.warning, error: patch.error }), id],
  );
  if (!rows[0]) throw new NotFoundError();
  return normalizeHeartbeatControl(rows[0].heartbeat_control);
}
