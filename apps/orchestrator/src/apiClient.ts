// Thin Devices API client - the orchestrator's only way of reaching
// Postgres/Redis/EdgeX-backed state (AGENTS.md section 4/10). Not a general
// SDK, just the handful of calls the process tick loop needs.

import type { MessageI18n } from "./messageText.js";
import { packageOfKind } from "./kindPackages.js";
import { tickProcesses } from "./tickProcesses.js";
import { config } from "./config.js";
import { holds, settle } from "./messageSettle.js";
import { cachedRead, tickShared } from "./shared.js";
import { createValueBatcher } from "./valueBatcher.js";
import { tickStats } from "./tickStats.js";

// `actingProcess` - the request made for the person that process acts for (the API's guard -
// `X-Acting-Process`: that person's rights, that person the author)
async function request<T>(path: string, options: RequestInit = {}, actingProcess?: number): Promise<T> {
  tickStats.request(options.method ?? "GET", path);
  // AGENTS_TO_DO.md, 2026-08-29 - server.ts's own tick() re-entrancy guard
  // (added the same day, to stop unbounded overlapping ticks) means a
  // fetch() that never settles now freezes every future tick permanently
  // instead of just adding to a pile - previously a real risk, since
  // nothing here had a timeout at all. AbortSignal.timeout() is the
  // built-in fetch mechanism for this, no extra dependency.
  const res = await fetch(`${config.apiUrl}${path}`, {
    signal: AbortSignal.timeout(config.apiRequestTimeoutMs),
    ...options,
    headers: {
      "X-Service-Token": config.serviceApiToken,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(actingProcess !== undefined ? { "X-Acting-Process": String(actingProcess) } : {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Devices API ${options.method ?? "GET"} ${path} failed: ${res.status} ${text}`);
  }
  return res.json() as Promise<T>;
}

// Minimal - only what apps/orchestrator's own process runners need
// (heartbeatControl.ts's fleet-wide staleness check, controlNode.ts's own
// pulse/heartbeat/sensor handling), not a full mirror of routes/nodes.ts's
// response shape.
// A process's state reports (critical / warning flags, metrics, active
// messages) are sent only when they differ from the last one sent for the
// same process and slot - most ticks change nothing (nexus-edge-aquarium
// AGENTS_TO_DO.md 2026-10-16: 141 of 247 requests a tick were such
// repeats). Re-sent anyway every `config.reportResendMs`, so a restarted
// API or a lost write converges; a failed send isn't remembered (tried
// again next tick). The same for an AUTO device value: written when it
// changes, re-asserted every `config.autoReassertMs` (a released MANUAL
// override gets its AUTO value from the API itself).
const lastSent = new Map<string, { body: string; at: number }>();

// `body` - what is compared with the last one sent; `send` - how it goes out (a request, or an item of a
// batch - batcher.ts)
function sendChanged(key: string, body: string, send: () => Promise<unknown>, resendMs = config.reportResendMs): Promise<unknown> {
  const now = Date.now();
  const prev = lastSent.get(key);
  if (prev && prev.body === body && now - prev.at < resendMs) return Promise.resolve({ status: "unchanged" });
  return send().then((result) => {
    lastSent.set(key, { body, at: now });
    return result;
  });
}

// A device's AUTO value - one request per device, NOT batched: each write goes on to EdgeX (core-command,
// device-service), and in a batch every process waited for the slowest one - the demo's ticks got worse
// (iot PERF_PROD_2026-11-05.md, 2026-11-06); a process's sequential writes keep their order.
const autoWrite = (deviceId: number, value: unknown) => request(`/devices/${deviceId}/auto`, { method: "PUT", body: JSON.stringify({ value }) });

export interface SeriesRecord {
  id: number;
  key: string;
  name: string;
  unit: string | null;
  deviceId: number | null;
  processId: number | null;
  valueKey: string | null;
  kind: "gauge" | "counter" | "state";
  mode: "period" | "change" | "off";
  periodS: number | null;
  deadband: number | null;
  maxIntervalS: number | null;
  staleS: number | null;
}

export interface SeriesDeclaration {
  valueKey: string;
  name: string;
  unit?: string | null;
  kind?: SeriesRecord["kind"];
  mode?: SeriesRecord["mode"];
  periodS?: number | null;
  deadband?: number | null;
  maxIntervalS?: number | null;
  staleS?: number | null;
}

export interface NodeRecord {
  id: number;
  name: string;
  type: string;
  // AGENTS.md section 87 - the base node this one is attached to, by id.
  parent_id: number | null;
  heartbeat_control: HeartbeatControlConfig;
  heartbeatStopped: boolean;
  heartbeatLastSeenAt: string | null;
  // PLAN_LIVENESS.md (2026-12-20): the node's state drawn by the API from its physical devices' EdgeX
  // OperatingStates - how many are DOWN of how many known; `heartbeatStale` - the level it amounts to
  liveness?: { level: "ok" | "warning" | "error"; down: number; total: number };
  // Partial physical network (AGENTS_TO_DO.md, 2026-08-09/10) - while
  // true, this node has no real hardware link to expect a heartbeat
  // from at all (its own physical side is simply not currently in the
  // loop), so heartbeatControl.ts's own staleness check skips it
  // entirely rather than raising a permanent, un-actionable "hasn't
  // sent a heartbeat" alarm for a node that was deliberately put into
  // simulated/bench-test mode.
  simulated: boolean;
  // AGENTS.md section 61 - the same request-time staleness result this
  // file's own evaluate() below recomputes independently for WEM/critical/
  // warning purposes; read here too so the live-push diff (heartbeatControl.ts)
  // doesn't need a third computation of the same thing.
  heartbeatStale: "ok" | "warning" | "error";
}

export interface AnnunciatorSlot {
  redDeviceId: number;
  yellowDeviceId: number;
  messageGroupId: number | null;
}

// A one-shot command a person gave a process (api routes/processes.ts,
// migrations/1690000000064): applied once, then reported done
// (completeCommand). Comes with the tick's process list.
export interface ProcessCommand {
  id: number;
  action: string;
  params: Record<string, unknown>;
}

export interface ProcessRecord {
  id: number;
  name: string;
  type: "controllable" | "permanent" | "simulation";
  kind: string;
  device_id: number | null;
  // pending one-shot commands (not older than the api's PROCESS_COMMAND_TTL_MS)
  commands?: ProcessCommand[];
  config: {
    min?: number;
    max?: number;
    // resource-monitor thresholds (AGENTS.md section 21), percentages. 0 or
    // undefined means "don't check this metric".
    cpuMax?: number;
    ramMax?: number;
    diskMax?: number;
    // Celsius, not a percentage like the three above - read from
    // /sys/class/thermal (resourceMonitor.ts). Absent when no thermal zone
    // is readable, e.g. a dev machine without container access to host
    // sysfs - same "0/undefined disables the check" rule still applies.
    tempMax?: number;
    cpuWarnMax?: number;
    ramWarnMax?: number;
    diskWarnMax?: number;
    tempWarnMax?: number;
    // a raised level holds until its metric falls this far below the
    // threshold (the metric's own unit) - resourceMonitor.ts; 0 - none
    hysteresis?: number;
    // ...and holds this long (s) after it fell below - resourceMonitor.ts
    holdSeconds?: number;
    // a level is raised only after its metric has been over this long (s) - resourceMonitor.ts; 30 by default
    raiseSeconds?: number;
    // temperature-control/temperature-monitor role -> deviceId mapping
    // (AGENTS_TO_DO.md's 2026-07-27 Device/Node refactor, roadmap Phase 4.1) - a
    // single `device_id` above no longer says enough once the sensor and
    // its two actuators are three separate atomic Devices, not one bundled
    // one with three named resources.
    sensorDeviceId?: number;
    heaterDeviceId?: number;
    coolerDeviceId?: number;
    // alarm-annunciator (AGENTS_TO_DO.md, 2026-08-02) - see
    // apps/api/src/routes/processes.ts's own ProcessConfig for the
    // authoritative shape this mirrors.
    slots?: AnnunciatorSlot[];
    testLevel?: { type: "warning" | "error"; level: number } | null;
    testSlotIndex?: number | null;
    // "control-node" kind (AGENTS_TO_DO.md, 2026-08-09 "НОДА КОНТРОЛЮ") -
    // device/node id mapping (same "loose jsonb, looked up by role" style
    // as sensorDeviceId/heaterDeviceId/coolerDeviceId above) plus its own
    // two-sided min/max/warnMin/warnMax thresholds for temperature and
    // humidity. `env` prefix (not `temp*`/`humidity*` plain) - resource-
    // monitor's own `tempMax`/`tempWarnMax` above are a different, ceiling-
    // only Celsius concept (host SoC temp), this is a two-sided enclosure
    // ambient range; the plain names would collide as duplicate object
    // keys on this same `config` type. `humidityDeviceId` is
    // nullable/absent - a DS18B20-only bring-up instance has no humidity
    // reading at all (see nexus-edge-aquarium's plugins/control-node/
    // process.ts), not a 0% reading.
    nodeId?: number;
    pulseDeviceId?: number;
    heartbeatDeviceId?: number;
    temperatureDeviceId?: number;
    humidityDeviceId?: number | null;
    envTempMin?: number;
    envTempMax?: number;
    envTempWarnMin?: number;
    envTempWarnMax?: number;
    envHumidityMin?: number;
    envHumidityMax?: number;
    envHumidityWarnMin?: number;
    envHumidityWarnMax?: number;
  };
  status?: "on" | "off";
  // Second of two independent gates a simulation process needs before it
  // should actually run (AGENTS_TO_DO.md, 2026-08-29): this Redis on/off
  // status, AND its own target Node/Device currently being in simulated
  // mode - not either alone. Only meaningful for type: "simulation".
  simulationTargetSimulated?: boolean;
  // Fleet-wide, unfiltered by any user's "hidden" dismissal (AGENTS.md's
  // Active Zummer section) - the active-buzzer process reads these across
  // every process to decide whether to sound, deliberately not the
  // `messages` field GET /processes also returns (that one excludes
  // hidden entries, which would let a dismissed notification silence a
  // still-active physical alarm).
  critical: boolean;
  warning: boolean;
  // the active (not hidden) messages - messageSettle.ts seeds its hold from them after a restart
  messages?: { type: MessageType; level: number; code: string; text: string; subject?: string | null; i18n?: MessageI18n | null }[];
  // Heartbeating Control (AGENTS.md) - `heartbeat_control` is this
  // process's own design-time config (Postgres); `heartbeatStopped`/
  // `heartbeatLastSeenAt` are its live Redis counterparts, both already
  // folded into this same GET /processes response so the heartbeat-control
  // process kind needs no separate call.
  heartbeat_control: HeartbeatControlConfig;
  heartbeatStopped: boolean;
  heartbeatLastSeenAt: string | null;
  // "heartbeat-control-test" kind only - its own internal simulate-
  // failure flag (Redis, set from its detail panel's switch, never the
  // generic ON/OFF status mechanism - AGENTS.md's Heartbeating Control
  // section explains why). Present on every process record regardless of
  // kind, same as heartbeatStopped above.
  heartbeatTestSimulateFailure: boolean;
}

// Mirrors apps/api's heartbeatControl.ts shape exactly (AGENTS.md's
// Heartbeating Control section) - no shared types package exists yet
// (AGENTS_TO_DO.md's refactoring notes, Etap 1/Phase 2) so this is hand-kept in
// sync, same known risk as every other cross-service DTO in this app.
export interface HeartbeatThreshold {
  numberSkippedTicks: number;
  level: number;
}

export interface HeartbeatControlConfig {
  stoppable: boolean;
  warning: HeartbeatThreshold | null;
  error: HeartbeatThreshold | null;
}

export interface ProcessMetrics {
  cpu: number;
  ram: number;
  disk: number;
  // Celsius. Absent when no thermal zone was readable (see
  // resourceMonitor.ts's readTempCelsius) - omitted from the payload
  // entirely rather than sent as 0, which would read as "freezing" instead
  // of "unknown".
  temp?: number;
}

export type MessageType = "warning" | "error" | "message";

export interface MessageInput {
  code: string;
  level: number;
  text: string;
  // what part of the process's domain it is about (an aquarium's service) - absent: the process as a whole
  subject?: string | null;
  // the text in the interface's language - the English template and its values (messageText.ts)
  i18n?: MessageI18n | null;
}

// Mirrors processMessages.AutoResolveMode (apps/api) - see
// syncActiveMessages there for what each mode means.
export type AutoResolveMode = "always" | "when-hidden" | "never";

// A Device is atomic now (AGENTS_TO_DO.md's 2026-07-27 Device/Node refactor) -
// exactly one value, not a map of named resources.
export interface DeviceRecord {
  id: number;
  value: unknown;
}

// Mirrors apps/api's message_levels row shape (AGENTS.md's Active Zummer
// section, beep-count/repeat-seconds redesign AGENTS_TO_DO.md 2026-08-01) -
// see apps/orchestrator/src/alarmPolicy.ts for what consumes this.
export interface MessageLevelRecord {
  type: "warning" | "error";
  level: number;
  mode: "off" | "constant" | "shortBeep" | "longBeep";
  beep_count: number | null;
  repeat_seconds: number;
}

// Mirrors apps/api's message_signal_timing singleton row shape - the
// beep-pattern timing profile shared by every level/type, admin-editable
// in Settings -> Message Levels (right-hand form). See
// apps/orchestrator/src/processes/activeBuzzer.ts for what consumes this.
export interface MessageSignalTimingRecord {
  short_beep_seconds: number;
  short_beep_pause_seconds: number;
  long_beep_seconds: number;
  long_beep_pause_seconds: number;
}

// Mirrors apps/api's dataLoggerControl.ts shape exactly (AGENTS.md's Data
// Logger section) - same hand-kept-in-sync caveat as HeartbeatControlConfig
// above.
export interface DataLoggerThreshold {
  numberSkippedPeriods: number;
  level: number;
}

export interface DataLoggerControlConfig {
  writeEnabled: boolean;
  periodSeconds: number | null;
  warning: DataLoggerThreshold | null;
  error: DataLoggerThreshold | null;
}

export interface DataLoggerControlEntry {
  id: number;
  name: string;
  dataLoggerControl: DataLoggerControlConfig;
  lastLoggedAt: string | null;
}

export interface DataLoggerSettings {
  errorWarningEnabled: boolean;
  tickLoggingEnabled: boolean;
}

const batchedValues = createValueBatcher((ids, maxAgeMs) =>
  request<{ values: Record<number, { value: unknown; at: number | null; source: string }> }>("/devices/values", {
    method: "POST",
    body: JSON.stringify({ ids, maxAgeMs }),
  }),
);

// a message's template with no package named - its process's (kindPackages.ts): the UI translates it in
// that package's words
const withPackage = (processId: number, entries: MessageInput[]): MessageInput[] =>
  entries.some((e) => e.i18n && !e.i18n.ns)
    ? entries.map((e) =>
        e.i18n && !e.i18n.ns
          ? { ...e, i18n: { ...e.i18n, ns: packageOfKind(tickProcesses().find((p) => p.id === processId)?.kind) } }
          : e,
      )
    : entries;

export const apiClient = {
  // the lists are read once per tick and shared by its processes (shared.ts);
  // `fetchProcesses` - the tick's own fresh read (server.ts)
  listProcesses: () => tickShared("processes", () => request<ProcessRecord[]>("/processes")),
  fetchProcesses: () => request<ProcessRecord[]>("/processes"),
  listNodes: () => tickShared("nodes", () => request<NodeRecord[]>("/nodes")),
  getDevice: (deviceId: number) => request<DeviceRecord>(`/devices/${deviceId}`),
  // AGENTS.md section 88 - many devices' current values in one call, served
  // from the cache wherever the cache is the source (actuators' commanded
  // value, simulated/virtual sensors), EdgeX only for a physical sensor
  // whose cached reading is older than `maxAgeMs` (API default from config).
  // ... the reads of processes running together coalesced (valueBatcher.ts)
  getDeviceValues: (deviceIds: number[], maxAgeMs?: number) => batchedValues(deviceIds, maxAgeMs),
  // Node-side counterpart of the heartbeat call below - see routes/
  // nodes.ts's POST /nodes/heartbeat (AGENTS_TO_DO.md, 2026-08-09).
  touchNodeHeartbeats: (nodeIds: number[]) =>
    request(`/nodes/heartbeat`, {
      method: "POST",
      body: JSON.stringify({ nodeIds }),
    }),
  // AGENTS.md's Active Zummer section - the admin-configured beep policy
  // per (type, level): kept until the table changes (an admin edit in
  // Settings -> Message Levels takes effect on the change event - shared.ts),
  // not read every tick.
  getMessageLevels: () => cachedRead("message-levels", ["message_levels"], () => request<MessageLevelRecord[]>("/message-levels")),
  // Same "read fresh every tick" convention as getMessageLevels above.
  getMessageSignalTiming: () => request<MessageSignalTimingRecord>("/message-signal-timing"),
  // Alarm Annunciator (AGENTS_TO_DO.md, 2026-08-02) - "does this group
  // currently have an active error/warning", read fresh every tick same
  // as message levels/signal timing above.
  getMessageGroupsActiveState: () =>
    request<
      { id: number; hasActiveError: boolean; hasActiveWarning: boolean; errorLevels?: number[]; warningLevels?: number[] }[]
    >("/message-groups/active-state"),
  // Orchestrator-driven write - only reaches EdgeX while the device is
  // still AUTO (AGENTS.md section 6); always records the intended value
  // even while a human has it overridden MANUAL via the UI.
  // Written on a change, re-asserted every config.autoReassertMs
  // (sendChanged); `always` - every call is written: a write whose arrival
  // itself is the signal (the control node's Pulse - its watchdog counts
  // the frames, the value never changes).
  // A one-shot command applied (ProcessCommand) - `result`: what the process says back (optional).
  completeCommand: (processId: number, commandId: number, result?: unknown) =>
    request(`/processes/${processId}/commands/${commandId}/done`, { method: "POST", body: JSON.stringify({ result }) }),
  setDeviceAuto: (deviceId: number, value: unknown, options: { always?: boolean } = {}) =>
    options.always
      ? autoWrite(deviceId, value)
      : sendChanged(`device:${deviceId}:auto`, JSON.stringify({ value }), () => autoWrite(deviceId, value), config.autoReassertMs),
  // For a readOnly device with no EdgeX backend at all - e.g. the
  // `weather-control` process's own computed `light-level` device
  // (devices/standalone/sensor/light-level). setDeviceAuto above would
  // reject a readOnly device outright; this hits PUT /devices/:id/reading
  // instead (routes/devices.ts's own comment explains why neither
  // .../auto nor .../simulate fits).
  setDeviceReading: (deviceId: number, value: unknown) =>
    request(`/devices/${deviceId}/reading`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    }),
  // For a readOnly device that DOES have a real EdgeX profile (e.g.
  // aquarium's `light-power-actual`) - a `simulation`-type process
  // (AGENTS_TO_DO.md, 2026-08-29) computes its value every tick the same
  // way setDeviceReading above does for a no-EdgeX device, but needs the
  // write to actually flow through EdgeX so other consumers see it as a
  // real reading. Hits PUT /devices/:id/simulate-auto, the unauthenticated
  // orchestrator-only counterpart of the human Dev Simulator's .../simulate
  // route (same split as setDeviceAuto/.../auto above).
  simulateDevice: (deviceId: number, value: unknown) =>
    request(`/devices/${deviceId}/simulate-auto`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    }),
  // Time series (api routes/series.ts): the series with their recording
  // policy, a process declaring the values it publishes, the logger's points
  listSeries: () => request<SeriesRecord[]>("/series"),
  declareSeries: (processId: number, items: SeriesDeclaration[]) =>
    request(`/series/declare`, { method: "POST", body: JSON.stringify({ processId, items }) }),
  writeSamples: (rows: { seriesId: number; t: number; v: number }[]) =>
    request(`/samples`, { method: "POST", body: JSON.stringify({ rows }) }),
  // several simulated readings in one request - each item's own result
  simulateDevices: (values: { id: number; value: unknown }[]) =>
    request<{ results: { id: number; ok: boolean; error?: string }[] }>(`/devices/simulate-auto`, {
      method: "PUT",
      body: JSON.stringify({ values }),
    }),
  // the state reports - sent only on a change (sendChanged above)
  // the state reports - sent only on a change, each its own request (not batched: in a batch every process
  // waited for the slowest part of all of them - iot PERF_PROD_2026-11-05.md, 2026-11-06)
  setCritical: (processId: number, critical: boolean) => {
    const body = JSON.stringify({ critical: critical || holds(processId, "error", config.messageClearAfterMs) });
    return sendChanged(`${processId}:critical`, body, () => request(`/processes/${processId}/critical`, { method: "POST", body }));
  },
  setMetrics: (processId: number, metrics: ProcessMetrics) => {
    const body = JSON.stringify(metrics);
    return sendChanged(`${processId}:metrics`, body, () => request(`/processes/${processId}/metrics`, { method: "POST", body }));
  },
  setWarning: (processId: number, warning: boolean) => {
    // an error held (settle above) wins over a warning, as a reported one does
    const body = JSON.stringify({ warning: (warning || holds(processId, "warning", config.messageClearAfterMs)) && !holds(processId, "error", config.messageClearAfterMs) });
    return sendChanged(`${processId}:warning`, body, () => request(`/processes/${processId}/warning`, { method: "POST", body }));
  },
  // WEM (AGENTS.md section 22) - `entries` must be the *complete current
  // set* of codes this process considers active for `type`, not just new
  // ones; the API reconciles that against what's already active (dedup,
  // resolve what's missing) - see processMessages.syncActiveMessages.
  // `autoResolve` defaults server-side to `"always"`/`"never"` (by type)
  // when omitted - only pass it explicitly for a `type: "message"` call
  // whose producer re-asserts its code every tick like a warning/error
  // would (see processMessages.syncActiveMessages's own doc comment for
  // what each mode does), not for a genuine one-shot notification.
  // Warnings and errors settle (settle above): gone from `entries`, one stays active `clearAfterMs` more.
  syncMessages: (
    processId: number,
    type: MessageType,
    reported: MessageInput[],
    autoResolve?: AutoResolveMode,
    { clearAfterMs = config.messageClearAfterMs }: { clearAfterMs?: number } = {},
  ) => {
    const entries = settle(processId, type, withPackage(processId, reported), clearAfterMs);
    return sendChanged(`${processId}:messages:${type}`, JSON.stringify({ type, entries, autoResolve }), () =>
      request(`/processes/${processId}/messages`, { method: "POST", body: JSON.stringify({ type, entries, autoResolve }) }),
    );
  },
  // Events - one-shot reports for the log only, never in the process's
  // active WEM list (api processMessages.logEvents).
  logEvents: (processId: number, entries: MessageInput[]) =>
    request(`/processes/${processId}/events`, {
      method: "POST",
      body: JSON.stringify({ entries: withPackage(processId, entries) }),
    }),
  // Forces an immediate fleet-wide public-state broadcast (AGENTS.md
  // section 24), outside the automatic critical/warning/new-message
  // triggers and the periodic timer - available for a process kind that
  // knows a change is time-sensitive in a way none of those cover. Not
  // called by any process kind today (nothing has needed it yet) - the
  // capability exists so a future one can reach for it without a new
  // endpoint. Always sends a body (even though `reason` is optional) -
  // `request()` above only sets Content-Type when a body is present, and a
  // bodyless POST with that header set is rejected by Fastify's JSON
  // parser (a real bug hit and fixed elsewhere in this codebase).
  forceStateBroadcast: (reason?: string) =>
    request("/processes/state/broadcast", {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  // Node counterpart of forceStateBroadcast above (AGENTS.md section 61) -
  // called once per tick by heartbeat-control's own runner, only with the
  // ids whose heartbeatStale tier actually changed since the previous
  // tick (never the whole fleet - a node's own row is cheap to refetch
  // individually server-side, unlike the process snapshot's one assembled
  // blob).
  broadcastNodeState: (nodeIds: number[], reason?: string) =>
    request("/nodes/state/broadcast", {
      method: "POST",
      body: JSON.stringify({ nodeIds, reason }),
    }),
  // System tick pulse (AGENTS_TO_DO.md, 2026-08-01) - the header's green
  // "alive" indicator. No body at all (not even an empty one) - `request()`
  // above only sets Content-Type when a body is present, so this stays a
  // genuinely bodyless POST, the same problem forceStateBroadcast's comment
  // describes solved from the other direction (always sending a body there
  // instead of never sending one here).
  tick: () => request("/system/tick", { method: "POST" }),
  // Heartbeating Control (AGENTS.md) - one batched call per tick from
  // index.ts's tick(), not one per process; see
  // apps/api/src/heartbeatControl.ts's touchHeartbeats for what this
  // actually writes.
  touchHeartbeats: (processIds: number[]) =>
    request("/processes/heartbeat", {
      method: "POST",
      body: JSON.stringify({ processIds }),
    }),
  // Data Logger (AGENTS.md) - the combined Devices-only list + the
  // process's own two global switches; see apps/api/src/dataLoggerControl.ts.
  // the configured devices only - the rest have nothing to log (read every tick)
  listDataLoggerControls: () => request<DataLoggerControlEntry[]>("/data-logger-controls?configured=true"),
  getDataLoggerSettings: () => request<DataLoggerSettings>("/data-logger-controls/settings"),
  // Reads the device's own current live value server-side and writes it
  // to log_device in one call - see routes/devices.ts's POST
  // /devices/:id/log.
  // the AI Assistant's calendar (processes/aiAssistant.ts) - the scheduled runs it started
  aiCalendarTick: () => request<{ started: number[] }>("/ai/calendar/tick", { method: "POST" }),
  logDeviceReading: (deviceId: number) =>
    request<{ status: string; value: unknown }>(`/devices/${deviceId}/log`, { method: "POST" }),
  // Generic escape hatch (AGENTS.md section 31) - a target project's own
  // process plugin (nexus-edge-aquarium's plugins/*/process.ts) can reach
  // its own private API routes (plugins/*/api.ts) this way, the same
  // `request()` every typed method above already uses, without needing
  // those routes added to this shared object.
  request: <T = unknown>(path: string, options?: RequestInit) => request<T>(path, options),
  // The same, made for the person the process acts for (its "Acts as" - set by an administrator, iot
  // AGENTS_TO_DO.md 2026-11-06): that person's rights, that person the author of what it records (a
  // maintenance process doing a technician's work). None set - the API refuses (403).
  asPerson: (processId: number) => ({
    request: <T = unknown>(path: string, options?: RequestInit) => request<T>(path, options, processId),
  }),
};
