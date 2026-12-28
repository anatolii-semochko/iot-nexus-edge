import type { FastifyBaseLogger, FastifyInstance } from "fastify";

import { scopeFilter } from "../access/scope.js";
import { requireAuth } from "../auth.js";
import * as dualDevicesModel from "../dualDevicesModel.js";
import { pool } from "../db.js";
import { getSystemActorUserId, logCommand } from "../commandLog.js";
import { logReading } from "../deviceLog.js";
import * as dataLoggerControl from "../dataLoggerControl.js";
import { EdgeXError, listEdgeXDevices, readValue, writeValue, type EdgeXDeviceStatus } from "../edgex.js";
import { entityChanges, type EntityChange } from "../entityChanges.js";
import { config } from "../config.js";
import { fieldWrite } from "../fieldWrite.js";
import { emulatedDeviceNames, reachedByModel } from "../emulatedLines.js";
import { publishDeviceEvent } from "../messaging.js";
import { noteRead, readErrorOf } from "../deviceReadErrors.js";
import { operatingStateOf, setOperatingState } from "../deviceOperatingStates.js";
import { republishNodes } from "./nodes.js";
import { devicesNeededFor, validateWrite, type ForbiddenRule } from "../validator.js";

/**
 * A Device's declared capabilities (Postgres `devices.capabilities`) - flat,
 * not an array (AGENTS_TO_DO.md's 2026-07-27 Device/Node refactor): a Device is
 * atomic, exactly one value, so there is nothing left to enumerate.
 * `edgexResource` is which EdgeX deviceResource/command this Device's value
 * is called under - an internal detail of talking to EdgeX, not something a
 * client ever addresses directly. `readOnly: true` marks a pure sensor - one
 * with no AUTO/MANUAL concept at all (see AGENTS.md section 6/7): such a
 * device never gets a `dualState`, and the normal MANUAL-override write path
 * (below) rejects it - the *EdgeX* device profile for a read-only sensor
 * still declares it `RW` (core-command itself would otherwise refuse to
 * accept writes at all), but Devices API is what actually polices "no
 * ordinary command surface for this device" - `/simulate` is the one
 * exception, dev-only.
 */
interface DeviceCapabilities {
  edgexResource?: string;
  readOnly?: boolean;
  min?: number;
  max?: number;
  step?: number;
  // UI redesign (AGENTS_TO_DO.md, 2026-08-14) - `color` (LED's own
  // pre-existing per-instance hint) already meant "which color to show
  // when this boolean device is active"; DevicesList.jsx's new icon
  // column reuses that exact same field for every boolean device type,
  // not just `led`. `physicalId` is a placeholder field only - not read
  // or written by anything yet (DeviceSettingsModal.jsx renders it
  // disabled), reserved for a future real hardware-address concept.
  color?: string;
  physicalId?: string;
  // Media device (AGENTS.md section 81) - its value is a Media Store id
  // (e.g. an image-caster's latest frame), not a displayable scalar. The
  // UI shows a preview and, when simulated, a file upload instead of a
  // value input.
  media?: boolean;
  // a write is an action, not a state to hold (a node's "clear faults") - as a type's library.json `writeIsAction`
  writeIsAction?: boolean;
}

interface DeviceRow {
  id: number;
  node_id: number | null;
  type: string;
  name: string;
  location: string | null;
  backend: "physical" | "virtual";
  edgex_device_name: string | null;
  // Partial physical network (AGENTS_TO_DO.md, 2026-08-09/10) - a second,
  // opt-in EdgeX registration this device can be redirected to. `simulated`
  // only has independent meaning for a standalone device (`node_id` null);
  // a node-attached device's *effective* simulated-ness always comes from
  // its own node instead (`node_simulated` below, joined in by every query
  // that needs to resolve which name is currently active) - see
  // `resolveEdgexName`.
  simulated: boolean;
  edgex_device_name_simulated: string | null;
  capabilities: DeviceCapabilities;
  data_logger_control: dataLoggerControl.DataLoggerControlConfig;
  created_at: string;
  updated_at: string;
}

/**
 * The device's EdgeX registration. Since 2026-12-21 (iot PLAN_SIMULATION.md stage 5) a device has one: the
 * simulated twins - a second, virtual registration a simulated node's devices were redirected to - are gone; a
 * simulated node's physical devices sit on emulated lines (the device emulator) and are talked to as real ones.
 * `edgex_device_name_simulated` stays in the table, unread - the projects' early migrations still write it.
 */
export function resolveEdgexName(row: { edgex_device_name: string | null }): string | null {
  return row.edgex_device_name;
}

interface NodeRow {
  id: number;
  forbidden: ForbiddenRule[];
}

interface DeviceListRow extends DeviceRow {
  node_name: string | null;
  node_simulated: boolean | null;
  device_group_ids: number[];
  icon_path: string | null;
}

// Resolved node name plus every Device Group this device belongs to
// (AGENTS_TO_DO.md, 2026-08-01), joined/aggregated in one query rather
// than the per-row N+1 idiom used elsewhere (withDeletable/withProcessIds)
// - this powers the Devices list page's node-name column and group
// filter for every row on every load, a hotter path than an admin
// group-list screen's tens-of-rows fetch. `icon_path` (2026-08-14, UI
// redesign) joins the Library Catalog by `type_name` - the same key
// `usedInProject` (routes/library.ts) already matches against - so the
// list's own icon column stays in sync with whatever the Library
// currently has for this device's type, no separate fetch needed.
const SELECT_DEVICE_LIST_BASE = `
  SELECT d.*, n.name AS node_name, n.simulated AS node_simulated,
    COALESCE(array_agg(dg.device_group_id) FILTER (WHERE dg.device_group_id IS NOT NULL), '{}') AS device_group_ids,
    li.icon_path
  FROM devices d
  LEFT JOIN nodes n ON n.id = d.node_id
  LEFT JOIN device_device_groups dg ON dg.device_id = d.id
  LEFT JOIN library_items li ON li.type_name = d.type AND li.kind = 'device'
`;

// Same node-join every other device query needs to resolve which EdgeX
// registration is actually active (resolveEdgexName) - separate from
// SELECT_DEVICE_LIST_BASE above since call sites here don't need the
// Device Group aggregation/GROUP BY that one carries.
const SELECT_DEVICE_WITH_NODE = `
  SELECT d.*, n.simulated AS node_simulated
  FROM devices d
  LEFT JOIN nodes n ON n.id = d.node_id
`;

/**
 * Computes this reading's overdue status server-side (AGENTS.md section 62 -
 * moves what DevicesList.jsx used to compute client-side, mirroring
 * nodeHeartbeatStaleness's own role for Nodes) and publishes a live `device`
 * event carrying it plus the reading's own value - so a passing tab that
 * already has this device open (or another tab entirely) converges without
 * needing to poll again itself. Always returns the freshly computed values
 * regardless, for the caller's own HTTP response.
 *
 * Publishes unconditionally, not only when isOverdue itself changed - an
 * earlier version gated on that (avoiding "needless" traffic), which
 * quietly broke live *value* updates for the common, healthy case where
 * isOverdue never changes at all: DevicesList.jsx's own live overlay would
 * then never receive anything after the initial mount fetch, even though
 * the value was being read fresh every `periodSeconds` the whole time
 * (found live: a device's displayed value visibly stopped advancing).
 * Unconditional publishing isn't excessive here specifically because
 * every caller is already naturally rate-limited to roughly `periodSeconds`
 * cadence - GET /devices/:id by a page's own one-time mount fetch plus
 * Data Logger's own periodic touch/write (dataLogger.ts's maybeTouch/
 * maybeLog), POST /devices/:id/log by the same write cadence - never a
 * tight per-tick loop.
 */
async function publishDeviceReading(
  device: { id: number; data_logger_control: dataLoggerControl.DataLoggerControlConfig },
  readingOriginMs: number | null,
  // `undefined` (distinct from a legitimate `null` reading) means "this
  // call has no reading to report" - a transient read failure, not "the
  // device's value is null" - same `value?: unknown` optionality
  // `DeviceEventEnvelope` already documents for metadata-only events,
  // reused here for the identical reason: omitting the key entirely lets
  // `useLiveDevice.js`'s own `'value' in event` merge leave the client's
  // last known-good value untouched instead of clobbering it.
  value: unknown,
  source: string,
): Promise<{ isOverdue: boolean; expiresAt: number | null }> {
  const result = dataLoggerControl.computeOverdue(device.data_logger_control, readingOriginMs, Date.now());
  await Promise.all([
    publishDeviceEvent({
      domain: "device",
      entityId: device.id,
      ...(value !== undefined ? { value } : {}),
      isOverdue: result.isOverdue,
      expiresAt: result.expiresAt,
      readError: readErrorOf(device.id),
      timestamp: new Date().toISOString(),
      source,
    }),
    // AGENTS_TO_DO.md, 2026-08-16 - lets GET /devices (the list route)
    // offer a cheap "last known" isOverdue per device, for the Devices
    // list's own status filter, without a live EdgeX read of its own.
    dataLoggerControl.setOverdueSnapshot(device.id, result.isOverdue, result.expiresAt),
  ]);
  return result;
}

/**
 * Records a live read's outcome (deviceReadErrors.ts) and, when the device's
 * error state changed, tells the open pages - a batch read publishes no
 * reading event of its own.
 */
async function noteReadOutcome(deviceId: number, err: unknown | null, source: string): Promise<void> {
  if (!noteRead(deviceId, err)) return;
  await publishDeviceEvent({ domain: "device", entityId: deviceId, readError: readErrorOf(deviceId), timestamp: new Date().toISOString(), source });
}

/**
 * The Device(s) whose CURRENTLY active EdgeX registration (resolveEdgexName)
 * is `edgexDeviceName` - what an event or upload arriving from the gateway
 * under that EdgeX name belongs to. Usually exactly one.
 */
export async function findActiveDevicesByEdgexName(edgexDeviceName: string): Promise<DeviceRowWithNode[]> {
  const result = await pool.query<DeviceRowWithNode>(
    `${SELECT_DEVICE_WITH_NODE} WHERE d.edgex_device_name = $1`,
    [edgexDeviceName],
  );
  return result.rows;
}

/**
 * A device's own push (AGENTS.md section 80), delivered by
 * edgexPushBridge.ts from EdgeX's message bus - takes exactly the same
 * path an ordinary read does (publishDeviceReading: live `device` event on
 * nexus.events + overdue snapshot), so the UI and every orchestrator
 * process see a pushed value the same way they see a polled one.
 *
 * Delivered to the Device of that EdgeX registration.
 */
export async function publishPushedReading(edgexDeviceName: string, readingOriginMs: number, value: unknown): Promise<number> {
  const targets = await findActiveDevicesByEdgexName(edgexDeviceName);
  await Promise.all(targets.map((row) => publishDeviceReading(row, readingOriginMs, value, "device-push")));
  return targets.length;
}


/**
 * A device's EdgeX OperatingState changed (edgexPushBridge.ts - core-metadata's
 * system event; PLAN_LIVENESS.md): UP / DOWN as the device-service decided it -
 * the SDK after AllowedFails failed requests, a transport's own protocol signal.
 * Every active Device on that registration gets a `device` event with it.
 */
export async function publishOperatingState(edgexDeviceName: string, state: string): Promise<number> {
  if (!setOperatingState(edgexDeviceName, state)) return 0;
  const targets = await findActiveDevicesByEdgexName(edgexDeviceName);
  // its node's state is drawn from its devices' (deviceOperatingStates.ts) - the node's page and its watch see it now
  const nodeIds = [...new Set(targets.map((row) => row.node_id).filter((id): id is number => id !== null))];
  if (nodeIds.length) await republishNodes(nodeIds, "device-operating-state");
  const timestamp = new Date().toISOString();
  await Promise.all(
    targets.map((row) =>
      publishDeviceEvent({ domain: "device", entityId: row.id, operatingState: state as "UP" | "DOWN", timestamp, source: "edgex-metadata" }),
    ),
  );
  return targets.length;
}

/**
 * Publishes a metadata-only `device` event (AGENTS_TO_DO.md, 2026-08-23) -
 * called after any write that changes a device's *registry* fields
 * (rename, Device Group membership, Node assignment, simulated toggle,
 * capabilities), not its reading. Carries the whole list-row shape as
 * `metadata` (not `value` - see messaging.ts's own envelope comment for
 * why conflating the two would corrupt useDeviceLiveState's rendered
 * value), so `DevicesList.jsx` can patch its own row in place instead of
 * needing a full `GET /devices` poll for cross-tab convergence - the
 * same problem section 61 already solved for Nodes' own `simulated`/
 * rename, applied here to Devices.
 */
async function publishDeviceMetadata(deviceId: number, source: string): Promise<void> {
  const row = await findDeviceListRow(String(deviceId));
  if (!row) return;
  await publishDeviceEvent({
    domain: "device",
    entityId: deviceId,
    metadata: row,
    timestamp: new Date().toISOString(),
    source,
  });
}

export async function deviceRoutes(app: FastifyInstance): Promise<void> {
  // List view: registry metadata plus EdgeX admin/operating state, fetched
  // once for every device.
  app.get<{ Querystring: { live?: string } }>("/devices", async (request) => {
    const all = await pool.query<DeviceListRow>(`${SELECT_DEVICE_LIST_BASE} GROUP BY d.id, n.name, n.simulated, li.icon_path ORDER BY d.name`);
    // a person limited to some DNP instances sees only theirs (access/scope.ts)
    const scope = await scopeFilter(request, "devices.view");
    const result = { rows: all.rows.filter((d) => !scope || scope.device(d.id)) };
    // `?live=false` - the registry only, without EdgeX's live status and the overdue snapshots (a process
    // mapping its devices by node and type needs no more - iot PERF_PROD_2026-11-05.md)
    if (request.query.live === "false") return result.rows;

    let edgexByName = new Map<string, EdgeXDeviceStatus>();
    try {
      edgexByName = new Map((await listEdgeXDevices()).map((d) => [d.name, d]));
    } catch (err) {
      app.log.warn({ err }, "failed to fetch EdgeX device list; returning registry data without live status");
    }

    // Last-known isOverdue per device (AGENTS_TO_DO.md, 2026-08-16) - for
    // the Devices list's own status filter, which needs a value for every
    // device up front, not just the ones a mounted DeviceRow has already
    // fetched. A snapshot, not live - "unknown yet" (no cache entry)
    // defaults to not-overdue, same stance computeOverdue itself takes.
    const overdueSnapshots = await dataLoggerControl.getOverdueSnapshots(result.rows.map((d) => d.id));

    return result.rows.map((device) => {
      const resolvedEdgexName = resolveEdgexName(device);
      const overdue = overdueSnapshots.get(device.id);
      return {
        ...device,
        edgex: resolvedEdgexName ? (edgexByName.get(resolvedEdgexName) ?? null) : null,
        isOverdue: overdue?.isOverdue ?? false,
        readError: readErrorOf(device.id),
      };
    });
  });

  // Batch read (AGENTS.md section 88) - the current values of many devices
  // in one call, for orchestrator processes that read a dozen devices a
  // tick (one GET /devices/:id each = one EdgeX core-command round trip
  // each). Served from the cache wherever the cache IS the source:
  // - an actuator (not readOnly): its Dual Devices Model active value -
  //   what was commanded (AUTO or a manual override);
  // - a sensor on a virtual EdgeX device (a virtual backend) or with no
  //   EdgeX backend: the cached reading - every
  //   write to it goes through publishReading();
  // - a PHYSICAL sensor: the cached reading while younger than `maxAgeMs`
  //   (config deviceValuesMaxAgeMs), else a live EdgeX read, which is then
  //   cached for the next caller.
  // A cache miss falls back to EdgeX too. Unknown ids are left out.
  // Response: { values: { [id]: { value, at, source } } } - `at` = ms of
  // the reading (null for a commanded value), `source` = state | cache |
  // edgex | error.
  app.post<{ Body: { ids: number[]; maxAgeMs?: number } }>("/devices/values", async (request, reply) => {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(Number).filter(Number.isFinite) : [];
    if (ids.length === 0) return reply.code(400).send({ error: "ids (number[]) required" });
    return { values: await readDeviceValues(ids, request.body.maxAgeMs ?? config.deviceValuesMaxAgeMs, app.log) };
  });

  // Detail view: registry metadata, the device's live value (read straight
  // from EdgeX core-command), and its Dual Devices Model state (AUTO/
  // MANUAL, valueAuto/valueManual) - singular now, not one entry per
  // resource, since a Device is atomic.
  app.get<{ Params: { id: string } }>("/devices/:id", async (request, reply) => {
    const device = await findDeviceListRow(request.params.id);
    if (!device) {
      return reply.code(404).send({ error: "device not found" });
    }

    let value: unknown = null;
    // Alongside `value`, not folded into it - the UI still needs to know
    // *how* to render/edit this device's single value (a Bool checkbox vs
    // a numeric stepper) and its display unit, the same metadata the old
    // per-resource EdgeXReading always carried.
    let valueType: string | null = null;
    let units: string | null = null;
    // EdgeX's own reading timestamp, ms epoch (AGENTS_TO_DO.md, 2026-08-14
    // UI redesign) - the Devices list's own overdue/staleness highlight
    // needs a reading time that's correct even on a fresh page load, not
    // just "since the WebSocket has been open" (the live overlay's own
    // `timestamp` only reflects events actually received this session).
    let readingOrigin: number | null = null;
    let dualState: dualDevicesModel.DeviceState | null = null;
    let isOverdue = false;
    let expiresAt: number | null = null;
    const resolvedEdgexName = resolveEdgexName(device);
    if (resolvedEdgexName && device.capabilities.edgexResource) {
      const edgexDeviceName = resolvedEdgexName;
      const edgexResource = device.capabilities.edgexResource;
      // Tracks a genuine read failure separately from `value` staying at
      // its `null` default - a transient EdgeX hiccup must never broadcast
      // `value: null` over the live socket (AGENTS_TO_DO.md 2026-09-14,
      // "значення... зникає... раз в секунду і перемальовується"): every
      // OTHER caller of `publishDeviceReading` always has a real reading,
      // so this was the one path capable of clobbering an already-good
      // live value with a false "no reading" on every client watching
      // this device, at whatever cadence something re-polls this route
      // (a 1s Data Logger interval reproduces this as a steady blink).
      // See `publishDeviceReading`'s own updated comment for the fix.
      let readFailed = false;
      try {
        const reading = await readValue(edgexDeviceName, edgexResource);
        value = reading.value;
        valueType = reading.valueType;
        units = reading.units ?? null;
        // EdgeX's own `origin` is nanoseconds since epoch (confirmed live,
        // 2026-08-14: a real reading's origin was a 19-digit number) - ms
        // for every JS Date/arithmetic consumer on this side.
        readingOrigin = Math.floor(reading.origin / 1e6);
        noteRead(device.id, null);
      } catch (err) {
        app.log.warn({ err, device: device.name }, "failed to read device value");
        readFailed = true;
        noteRead(device.id, err);
      }
      // a virtual device: EdgeX gives the type and the units, the value is the cache's (its EdgeX
      // registration is synced only every SIMULATED_EDGEX_SYNC_MS - simulate-auto)
      if (cacheIsSourceFor(device, resolvedEdgexName)) {
        const cached = await dualDevicesModel.getReading(device.id);
        if (cached) {
          value = cached.value;
          readingOrigin = Date.parse(cached.updatedAt);
          readFailed = false;
        }
        // the cache is its source - an EdgeX hiccup is no link failure of its
        noteRead(device.id, null);
      }
      // A pure sensor (readOnly) has no AUTO/MANUAL mode at all - no
      // dualState, rather than defaulting to a misleading "AUTO".
      if (!device.capabilities.readOnly) {
        try {
          dualState = await dualDevicesModel.getState(device.id);
        } catch (err) {
          app.log.warn({ err, device: device.name }, "failed to read Dual Devices Model state");
        }
      }
      ({ isOverdue, expiresAt } = await publishDeviceReading(
        device,
        readingOrigin,
        readFailed ? undefined : value,
        "device-read",
      ));
    } else if (device.capabilities.readOnly) {
      // No EdgeX/hardware backend at all (e.g. `light-level`, AGENTS.md
      // section 66) - the only way such a Device's value ever changes is
      // a process calling PUT /devices/:id/reading, which writes
      // straight into the `state:*` cache via
      // dualDevicesModel.publishReading(). Read it back from there
      // instead of a live EdgeX call, which this Device has nothing to
      // resolve to.
      const reading = await dualDevicesModel.getReading(device.id);
      if (reading) {
        value = reading.value;
        readingOrigin = Date.parse(reading.updatedAt);
        ({ isOverdue, expiresAt } = await publishDeviceReading(device, readingOrigin, value, "device-read"));
      }
    }

    return { ...device, value, valueType, units, dualState, readingOrigin, isOverdue, expiresAt, readError: readErrorOf(device.id) };
  });

  // Write path (UI-driven): Model State Validator, then Dual Devices Model
  // setManualActive (a direct UI write *is* what puts a device into MANUAL -
  // see AGENTS.md section 6), then proxy to EdgeX core-command. Used today
  // by the dev simulator page to override a virtual device's sensor values.
  app.put<{ Params: { id: string }; Body: { value: unknown } }>(
    "/devices/:id",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { value } = request.body;
      if (value === undefined) {
        return reply.code(400).send({ error: "request body must include a 'value'" });
      }

      const device = await requireEdgeXDevice(request.params.id, reply);
      if (!device) return;

      if (device.capabilities.readOnly) {
        return reply
          .code(400)
          .send({ error: `device '${device.name}' is read-only - it has no AUTO/MANUAL mode`, hint: "use .../simulate for dev testing" });
      }

      // Logged as an attempt, not just a success (AGENTS.md section 22) -
      // a rejected command is often the more interesting thing to audit,
      // so this runs before the forbidden-state/EdgeX checks below, not
      // gated on them succeeding.
      await logCommand({ deviceId: device.id, action: "write", value, source: "api", actorUserId: request.user.sub });

      const forbidden = await checkForbidden(device, value, app.log);
      if (!forbidden.ok) {
        return reply.code(409).send({ error: "forbidden state", reason: forbidden.reason });
      }

      const state = await dualDevicesModel.setManualActive(device.id, value);
      if (!(await writeOrReject(reply, device.resolvedEdgexName, device.capabilities.edgexResource, value))) return;
      return { status: "ok", state };
    },
  );

  // Dev-only path for readOnly (sensor) devices: writes straight through to
  // EdgeX, bypassing the Dual Devices Model entirely - a pure sensor has no
  // AUTO/MANUAL concept (see the DeviceCapabilities comment above), so this
  // exists purely to let the Dev Simulator inject a new simulated reading
  // for a virtual device, the same way a physical sensor would push a new
  // value on its own.
  app.put<{ Params: { id: string }; Body: { value: unknown } }>(
    "/devices/:id/simulate",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { value } = request.body;
      if (value === undefined) {
        return reply.code(400).send({ error: "request body must include a 'value'" });
      }

      const device = await requireEdgeXDevice(request.params.id, reply);
      if (!device) return;

      if (!device.capabilities.readOnly) {
        return reply
          .code(400)
          .send({ error: `device '${device.name}' is not read-only`, hint: "use PUT /devices/:id instead" });
      }

      await logCommand({ deviceId: device.id, action: "simulate", value, source: "api", actorUserId: request.user.sub });

      if (!(await writeOrReject(reply, device.resolvedEdgexName, device.capabilities.edgexResource, value))) return;
      // No Dual Devices Model state for a readOnly device, but the new
      // reading still needs to reach the state:* cache and nexus.events -
      // otherwise this device could never do what it exists to test
      // (AGENTS.md section 9): pushing a live value change onto the bus.
      await dualDevicesModel.publishReading(device.id, value, "api");
      return { status: "ok" };
    },
  );

  // Orchestrator-driven equivalent of .../simulate above, same "auto" vs
  // bare-route split as .../auto below: a `simulation`-type process (a
  // readOnly Device WITH an EdgeX profile, AGENTS_TO_DO.md 2026-08-29,
  // e.g. aquarium's light-power-actual) needs to push a computed value
  // every tick the same way .../simulate does, but has no user session to
  // authenticate with or attribute a logCommand entry to - unlike a
  // human's Dev Simulator action, a process re-asserting its own computed
  // reading isn't a "command" worth auditing (same reasoning .../reading's
  // own comment gives for not calling logCommand either).
  app.put<{ Params: { id: string }; Body: { value: unknown } }>(
    "/devices/:id/simulate-auto",
    async (request, reply) => {
      const { value } = request.body;
      if (value === undefined) {
        return reply.code(400).send({ error: "request body must include a 'value'" });
      }

      const device = await requireEdgeXDevice(request.params.id, reply);
      if (!device) return;

      if (!device.capabilities.readOnly) {
        return reply
          .code(400)
          .send({ error: `device '${device.name}' is not read-only`, hint: "use PUT /devices/:id/auto instead" });
      }

      if (!cacheIsSourceFor(device, device.resolvedEdgexName)) {
        const resource = device.capabilities.edgexResource;
        if (!resource) return reply.code(400).send({ error: `device '${device.name}' has no EdgeX resource` });
        try {
          await dualDevicesModel.publishReading(device.id, await simulateOverBus(device.resolvedEdgexName, resource, value), "process");
        } catch (err) {
          return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
        }
        return { status: "ok" };
      }
      if (edgexSyncDue(device.id) && !(await writeOrReject(reply, device.resolvedEdgexName, device.capabilities.edgexResource, value))) return;
      await dualDevicesModel.publishReading(device.id, value, "process");
      return { status: "ok" };
    },
  );

  // The same for several devices in ONE request (nexus-edge-aquarium
  // AGENTS_TO_DO.md 2026-10-16, the Raspberry budget): a simulation
  // publishes its readings together - one HTTP round trip, the EdgeX
  // writes in parallel. Each item answers for itself ({id, ok, error?});
  // one failing item doesn't fail the others.
  app.put<{ Body: { values: { id: number; value: unknown }[] } }>("/devices/simulate-auto", async (request, reply) => {
    const values = request.body?.values;
    if (!Array.isArray(values)) return reply.code(400).send({ error: "request body must include 'values' - [{id, value}]" });
    // the devices in one query, not one per value (iot PERF_PROD_2026-11-05.md)
    const ids = values.map((v) => Number(v?.id)).filter(Number.isFinite);
    const byId = new Map(
      (await pool.query<DeviceRowWithNode>(`${SELECT_DEVICE_WITH_NODE} WHERE d.id = ANY($1::int[])`, [ids])).rows.map((r) => [r.id, r]),
    );
    // the readings published together after the checks (one Redis pipeline - publishReadings)
    const published: { deviceId: number; value: unknown }[] = [];
    const results = await Promise.all(
      values.map(async ({ id, value }) => {
        try {
          if (value === undefined) return { id, ok: false, error: "no value" };
          const device = byId.get(Number(id));
          if (!device) return { id, ok: false, error: "device not found" };
          const edgexName = resolveEdgexName(device);
          if (!edgexName || !device.capabilities.edgexResource) return { id, ok: false, error: "device is not backed by EdgeX" };
          if (!device.capabilities.readOnly) return { id, ok: false, error: "device is not read-only" };
          if (!cacheIsSourceFor(device, edgexName)) {
            published.push({ deviceId: device.id, value: await simulateOverBus(edgexName, device.capabilities.edgexResource, value) });
            return { id, ok: true };
          }
          if (edgexSyncDue(device.id)) await writeValue(edgexName, device.capabilities.edgexResource, value);
          published.push({ deviceId: device.id, value });
          return { id, ok: true };
        } catch (err) {
          return { id, ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      }),
    );
    await dualDevicesModel.publishReadings(published, "process");
    return { results };
  });

  // Orchestrator-driven equivalent of the write path above: records
  // valueAuto, but only reaches EdgeX if the device is currently in AUTO
  // mode (a manual override keeps winning until released). Called every
  // tick by whichever control-loop process plugin owns this device (e.g.
  // a target project's own temperature-control - the base platform's own
  // copy was removed in the 2026-07-29 "chistiy proekt" decision).
  app.put<{ Params: { id: string }; Body: { value: unknown } }>("/devices/:id/auto", async (request, reply) => {
    const { code, body } = await applyAuto(request.params.id, request.body?.value, app.log);
    return reply.code(code).send(body);
  });

  // Orchestrator-driven: a device's AUTO value recorded, and written to EdgeX
  // while the device is in AUTO (a manual override keeps winning until released).
  async function applyAuto(id: string, value: unknown, log: FastifyBaseLogger): Promise<{ code: number; body: unknown }> {
    const reply = replyCapture();
    if (value === undefined) return { code: 400, body: { error: "request body must include a 'value'" } };
    const device = await requireEdgeXDevice(id, reply);
    if (!device) return reply.result();
    if (device.capabilities.readOnly) {
      return { code: 400, body: { error: `device '${device.name}' is read-only - it has no AUTO/MANUAL mode` } };
    }

    // A control-loop process re-asserts its computed output every tick by
    // design (so a device that drifted independently still gets corrected
    // next cycle) - not just on change. Logging every one of those
    // reassertions as if it were a new command flooded log_command
    // (41k+ rows observed live in one running project, AGENTS_TO_DO.md
    // 2026-08-01). Only log when valueAuto actually changes - mirrors
    // dualDevicesModel.ts's own publishReading() precedent, which already
    // dropped this exact "log every tick" behavior for log_device in the
    // 2026-07-27 refactor. The reassertion write/publish below still runs
    // every tick regardless - only the audit log entry is suppressed.
    // ... and only as the device type's audit policy says (auditPolicyOf)
    const previousState = await dualDevicesModel.getState(device.id);
    if (auditable(await auditPolicyOf(device.type), previousState.valueAuto, value)) {
      await logCommand({ deviceId: device.id, action: "auto", value, source: "api", actorUserId: await getSystemActorUserId() });
    }

    const forbidden = await checkForbidden(device, value, log);
    if (!forbidden.ok) return { code: 409, body: { error: "forbidden state", reason: forbidden.reason } };

    const state = await dualDevicesModel.setActive(device.id, value);
    if (state.mode === "AUTO" && !(await writeOrReject(reply, device.resolvedEdgexName, device.capabilities.edgexResource, value))) {
      return reply.result();
    }
    return { code: 200, body: { status: "ok", state } };
  }

  // Orchestrator-driven write for a readOnly device with no EdgeX backend
  // at all - e.g. `light-level` (devices/standalone/sensor/light-level),
  // a categorical value computed by the `weather-control` process from
  // another device's raw reading, added 2026-08-23 (Node Weather
  // Control.txt, AGENTS_TO_DO.md). Neither existing write path fits: PUT
  // .../auto requires a resolvable EdgeX device via requireEdgeXDevice and
  // rejects readOnly devices outright (this route's own check above), and
  // PUT .../simulate ALSO requires a resolvable EdgeX device (it writes
  // the value out to EdgeX, not just the state:* cache - see that route's
  // own writeOrReject call) - neither works for a Device that was never
  // meant to have hardware behind it. This route skips EdgeX entirely and
  // goes straight to dualDevicesModel.publishReading(), the same
  // cache-refresh-and-publish primitive .../simulate already uses for its
  // own state:*/nexus.events side effects.
  //
  // Not logged via logCommand - unlike a human's .../simulate action, a
  // process re-asserting its own computed reading every tick isn't a
  // "command" worth auditing, any more than an ordinary EdgeX-sourced
  // sensor reading is (those are never logged either).
  app.put<{ Params: { id: string }; Body: { value: unknown } }>(
    "/devices/:id/reading",
    async (request, reply) => {
      const { value } = request.body;
      if (value === undefined) {
        return reply.code(400).send({ error: "request body must include a 'value'" });
      }

      const device = await findDevice(request.params.id);
      if (!device) {
        return reply.code(404).send({ error: "device not found" });
      }
      if (!device.capabilities.readOnly) {
        return reply
          .code(400)
          .send({ error: `device '${device.name}' is not read-only`, hint: "use PUT /devices/:id/auto instead" });
      }

      await dualDevicesModel.publishReading(device.id, value, "process");
      return { status: "ok" };
    },
  );

  // Releases a device from MANUAL back to AUTO - the orchestrator's last
  // computed value takes over immediately.
  app.post<{ Params: { id: string } }>(
    "/devices/:id/release",
    { preHandler: requireAuth },
    async (request, reply) => {
      const device = await requireEdgeXDevice(request.params.id, reply);
      if (!device) return;

      if (device.capabilities.readOnly) {
        return reply.code(400).send({ error: `device '${device.name}' is read-only - it has no AUTO/MANUAL mode` });
      }

      await logCommand({ deviceId: device.id, action: "release", source: "api", actorUserId: request.user.sub });

      const action = await writeActionOf(device);
      if (action) {
        // the last AUTO value was a command already carried out (a dose) - not given again; what the person
        // started is ended, before the mode changes: the process's next command isn't cut short
        const { mode } = await dualDevicesModel.getState(device.id);
        const ended =
          mode !== "MANUAL" ||
          action.releaseValue === null ||
          (await writeOrReject(reply, device.resolvedEdgexName, device.capabilities.edgexResource, action.releaseValue));
        const state = await dualDevicesModel.release(device.id);
        return ended ? { status: "ok", state } : undefined;
      }

      const state = await dualDevicesModel.release(device.id);
      if (state.valueAuto !== undefined) {
        const forbidden = await checkForbidden(device, state.valueAuto, app.log);
        if (!forbidden.ok) {
          return reply.code(409).send({ error: "forbidden state", reason: forbidden.reason });
        }
        if (!(await writeOrReject(reply, device.resolvedEdgexName, device.capabilities.edgexResource, state.valueAuto))) return;
      }
      return { status: "ok", state };
    },
  );

  // Called by apps/orchestrator's Data Logger runner (AGENTS.md's Data
  // Logger section) once a device's configured period is actually due -
  // reads the device's own current live value the same way GET
  // /devices/:id does, writes it to `log_device`, and touches this
  // device's `lastLoggedAt` in the same call so the orchestrator doesn't
  // need a second round-trip. Best-effort (mirrors logCommand/logReading
  // themselves) - a logging failure must never surface as a write error
  // to a caller that's only trying to observe, not command, the device.
  app.post<{ Params: { id: string } }>("/devices/:id/log", async (request, reply) => {
    const device = await findDevice(request.params.id);
    if (!device) {
      return reply.code(404).send({ error: "device not found" });
    }
    const resolvedEdgexName = resolveEdgexName(device);
    if (!resolvedEdgexName || !device.capabilities.edgexResource) {
      return reply.code(400).send({ error: `device '${device.name}' has no EdgeX resource to read` });
    }

    // a virtual / simulated device - its cached reading (as the detail view above), no EdgeX round trip
    const cached = cacheIsSourceFor(device, resolvedEdgexName) ? await dualDevicesModel.getReading(device.id) : null;
    let reading: { value: unknown; origin: number };
    if (cached) reading = { value: cached.value, origin: Date.parse(cached.updatedAt) * 1e6 };
    else {
      try {
        reading = await readValue(resolvedEdgexName, device.capabilities.edgexResource);
      } catch (err) {
        await noteReadOutcome(device.id, err, "data-logger");
        throw err;
      }
      noteRead(device.id, null);
    }
    await logReading({ deviceId: device.id, value: reading.value, source: "data-logger" });
    await dataLoggerControl.touchLastLoggedAt(device.id);
    // AGENTS.md section 62 - this is the orchestrator's own periodic
    // write-cadence read, the other place (besides an on-demand UI GET)
    // this app ever reads a device's live value - piggybacks the same
    // overdue-changed check/publish rather than leaving Data Logger's own
    // reads unable to converge the Devices list live.
    await publishDeviceReading(device, Math.floor(reading.origin / 1e6), reading.value, "data-logger");
    return { status: "ok", value: reading.value };
  });

  // UI-driven - which Device Groups (routes/deviceGroups.ts) this device
  // currently belongs to (AGENTS_TO_DO.md, 2026-08-01) - a device is a
  // logical workplace and can be in several groups at once (shared
  // devices, e.g. a siren in both a "fire" and "intrusion" group).
  // Fetched on-demand only when the per-device Settings popup opens, same
  // shape as processes.ts's tab-groups/message-groups endpoints.
  app.get<{ Params: { id: string } }>("/devices/:id/device-groups", async (request, reply) => {
    const device = await findDevice(request.params.id);
    if (!device) {
      return reply.code(404).send({ error: "device not found" });
    }

    const result = await pool.query<{ device_group_id: number }>(
      "SELECT device_group_id FROM device_device_groups WHERE device_id = $1",
      [device.id],
    );
    return result.rows.map((row) => row.device_group_id);
  });

  // Replaces the full membership set in one transaction (not incremental
  // add/remove) - matches the checkbox-multiselect popup that's this
  // route's only caller, which always submits the complete new set.
  app.put<{ Params: { id: string }; Body: { deviceGroupIds: number[] } }>(
    "/devices/:id/device-groups",
    async (request, reply) => {
      const device = await findDevice(request.params.id);
      if (!device) {
        return reply.code(404).send({ error: "device not found" });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM device_device_groups WHERE device_id = $1", [device.id]);
        for (const deviceGroupId of request.body.deviceGroupIds) {
          await client.query(
            "INSERT INTO device_device_groups (device_id, device_group_id) VALUES ($1, $2)",
            [device.id, deviceGroupId],
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      await publishDeviceMetadata(device.id, "device-groups-changed");
      return { status: "ok" };
    },
  );

  // A device may or may not belong to a Node (single, nullable - unchanged
  // from the 2026-07-27 Device/Node refactor); reassigned here from the
  // same per-device Settings popup that edits this device's Device Group
  // memberships above (AGENTS_TO_DO.md, 2026-08-01: "Маппінг груп і нод
  // пристрою відбувається в Config попапі кожного елемента DN").
  app.patch<{ Params: { id: string }; Body: { nodeId: number | null } }>(
    "/devices/:id/node",
    async (request, reply) => {
      const result = await pool.query<{ id: number }>(
        "UPDATE devices SET node_id = $1, updated_at = now() WHERE id = $2 RETURNING id",
        [request.body.nodeId, request.params.id],
      );
      if (!result.rows[0]) return reply.code(404).send({ error: "device not found" });
      await publishDeviceMetadata(result.rows[0].id, "device-node-changed");
      return findDeviceListRow(request.params.id);
    },
  );

  // Partial physical network (AGENTS_TO_DO.md, 2026-08-09/10) - toggles
  // this *standalone* device's own simulated redirect. Node is the
  // switching granularity for a node-attached device (confirmed with the
  // user) - rejected here with a pointer to the node-level route instead,
  // not silently accepted and ignored (this device would otherwise still
  // resolve through its node regardless of what this column says -
  // resolveEdgexName never even reads it for a node-attached device -
  // better to fail loudly than let a client believe a no-op call worked).
  app.patch<{ Params: { id: string }; Body: { simulated: boolean } }>(
    "/devices/:id/simulated",
    { preHandler: requireAuth },
    async (request, reply) => {
      const device = await findDevice(request.params.id);
      if (!device) return reply.code(404).send({ error: "device not found" });

      if (device.node_id !== null) {
        return reply
          .code(409)
          .send({ error: "device belongs to a node - toggle the node's own simulated mode instead" });
      }
      // a physical device is simulated on an emulated line only (its world the model's, the bus still real)
      if (request.body.simulated && device.backend === "physical" && device.edgex_device_name) {
        if (!reachedByModel([device.edgex_device_name], await emulatedDeviceNames())) {
          return reply.code(409).send({ error: "the device's line is real - put it on an emulated line first" });
        }
      }

      await logCommand({
        deviceId: device.id,
        action: request.body.simulated ? "simulated-on" : "simulated-off",
        source: "api",
        actorUserId: request.user.sub,
      });

      const result = await pool.query<{ id: number }>(
        "UPDATE devices SET simulated = $1, updated_at = now() WHERE id = $2 RETURNING id",
        [request.body.simulated, request.params.id],
      );
      if (!result.rows[0]) return reply.code(404).send({ error: "device not found" });
      // No auto-activation of an attached simulation process here anymore
      // (2026-08-29, reversed from an earlier design) - same reasoning as
      // routes/nodes.ts's own PATCH /:id/simulated: a simulation process's
      // ON/OFF is exclusively operator-controlled, never written by this
      // route.
      await publishDeviceMetadata(result.rows[0].id, "device-simulated-changed");
      return findDeviceListRow(request.params.id);
    },
  );

  // Renaming, from the same per-device Settings popup as the group/node
  // assignment above (AGENTS_TO_DO.md, 2026-08-01 filter-row/Config
  // follow-up). `devices.name` is UNIQUE, same 409 handling as every
  // named-entity rename in this app (processGroups.ts etc).
  app.patch<{ Params: { id: string }; Body: { name: string } }>(
    "/devices/:id/name",
    async (request, reply) => {
      const name = request.body.name?.trim();
      if (!name) return reply.code(400).send({ error: "name is required" });

      try {
        const result = await pool.query<{ id: number }>(
          "UPDATE devices SET name = $1, updated_at = now() WHERE id = $2 RETURNING id",
          [name, request.params.id],
        );
        if (!result.rows[0]) return reply.code(404).send({ error: "device not found" });
        await publishDeviceMetadata(result.rows[0].id, "device-renamed");
        return findDeviceListRow(request.params.id);
      } catch (err) {
        if (isUniqueViolation(err)) {
          // Scope-neutral on purpose - the unique constraint is now
          // node-scoped for a node-attached device but still global for a
          // standalone one (migration 1690000000052), and this route has
          // no cheap way to tell which case just fired without an extra
          // query.
          return reply.code(409).send({ error: "a device with this name already exists" });
        }
        throw err;
      }
    },
  );

  // Partial jsonb merge onto `capabilities` (AGENTS_TO_DO.md, 2026-08-14
  // UI redesign) - same "loose config, interpreted by the consumer"
  // pattern `processes/:id/config` already uses. Deliberately generic
  // (any capability key, not just `color`/`physicalId`) rather than a
  // narrow endpoint per field - this is admin-only settings, not a hot
  // control-loop path.
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    "/devices/:id/capabilities",
    { preHandler: requireAuth },
    async (request, reply) => {
      const device = await findDevice(request.params.id);
      if (!device) return reply.code(404).send({ error: "device not found" });

      const capabilities = { ...device.capabilities, ...request.body };
      await logCommand({
        deviceId: device.id,
        action: "config",
        value: request.body,
        source: "api",
        actorUserId: request.user.sub,
      });
      await pool.query("UPDATE devices SET capabilities = $1, updated_at = now() WHERE id = $2", [
        capabilities,
        device.id,
      ]);
      await publishDeviceMetadata(device.id, "device-capabilities-changed");
      return findDeviceListRow(request.params.id);
    },
  );

  // System-wide aggregate of every controllable device's mode (AGENTS.md
  // section 6). The full device list comes from Postgres (the source of
  // truth for what devices exist) - a device untouched in Redis is
  // implicitly AUTO, not simply absent from the count.
  app.get("/system/mode", async () => {
    const result = await pool.query<Pick<DeviceRow, "id" | "capabilities">>("SELECT id, capabilities FROM devices");
    const deviceIds = result.rows.filter((device) => !device.capabilities.readOnly).map((device) => device.id);
    return { mode: await dualDevicesModel.systemMode(deviceIds) };
  });
}

/** Devices' current values (POST /devices/values above; an AI proposal's readings) - a physical sensor's cache no older than `maxAgeMs`. */
export async function readDeviceValues(
  ids: number[],
  maxAgeMs: number,
  log: Pick<FastifyBaseLogger, "warn">,
): Promise<Record<number, { value: unknown; at: number | null; source: string; down?: boolean }>> {
  const rows = (await pool.query<DeviceRowWithNode>(`${SELECT_DEVICE_WITH_NODE} WHERE d.id = ANY($1::int[])`, [ids])).rows;
  const { readings, states } = await dualDevicesModel.getCachedBatch(rows.map((r) => r.id));
  const now = Date.now();
  // `down` - the device's EdgeX OperatingState is DOWN (PLAN_LIVENESS.md): no value - the interfaces say so
  // in their own standard (Sparkplug is_null / DDEATH, OPC UA Bad_CommunicationError, Modbus 0x0B)
  const values: Record<number, { value: unknown; at: number | null; source: string; down?: boolean }> = {};
  await Promise.all(
    rows.map(async (row, i) => {
      const caps = row.capabilities;
      const state = states[i];
      const resolved = resolveEdgexName(row);
      const down = !!resolved && operatingStateOf(resolved) === "DOWN";
      if (!caps.readOnly && state.active !== undefined) {
        // an actuator - what was commanded (a process reads its own command back), flagged when DOWN
        values[row.id] = { value: state.active, at: null, source: "state", ...(down ? { down } : {}) };
        return;
      }
      if (down) {
        values[row.id] = { value: null, at: null, source: "error", down };
        return;
      }
      const cached = readings[i];
      const cachedAt = cached ? Date.parse(cached.updatedAt) : null;
      const cacheIsSource = cacheIsSourceFor(row, resolved);
      if (cached && (cacheIsSource || (cachedAt !== null && now - cachedAt <= maxAgeMs))) {
        values[row.id] = { value: cached.value, at: cachedAt, source: "cache" };
        return;
      }
      if (!resolved || !caps.edgexResource) {
        values[row.id] = { value: null, at: null, source: "error" };
        return;
      }
      try {
        const reading = await readValue(resolved, caps.edgexResource);
        const at = Math.floor(reading.origin / 1e6);
        values[row.id] = { value: reading.value, at, source: "edgex" };
        // a sensor's reading is cached for the next caller; so is any device whose cache is the source
        // (a virtual / simulated one: its EdgeX value changes only through this API's own writes) - an
        // actuator never given an AUTO value was otherwise read from EdgeX on every call, each tick
        // (iot PERF_PROD_2026-11-05.md: 32 demo devices, ~40 EdgeX reads / s)
        if (caps.readOnly || cacheIsSource) await dualDevicesModel.cacheReading(row.id, reading.value, at, "batch-read");
        // a physical device's new value - the open pages see what the processes read (a live chart
        // of it, 2026-12-20); only a change, so a steady value costs no traffic
        if (!cacheIsSource && (!cached || cached.value !== reading.value))
          await publishDeviceEvent({ domain: "device", entityId: row.id, value: reading.value, timestamp: new Date(at).toISOString(), source: "batch-read" });
        await noteReadOutcome(row.id, null, "batch-read");
      } catch (err) {
        log.warn({ err, device: row.name }, "batch read: EdgeX read failed");
        values[row.id] = { value: null, at: null, source: "error" };
        if (!cacheIsSource) await noteReadOutcome(row.id, err, "batch-read");
      }
    }),
  );
  return values;
}

export interface DeviceRowWithNode extends DeviceRow {
  node_simulated: boolean | null;
}

// A device type's audit policy for process-written AUTO values (Library
// `library.json` auditAuto, migrations/1690000000059): read from the
// catalog once, dropped when a Library item changes (entityChanges.ts).
let auditPolicies: { byType: Map<string, string> } | null = null;
entityChanges.on("change", (change: EntityChange) => {
  if (change.table === "library_items" || change.op === "resync") auditPolicies = null;
});

async function auditPolicyOf(type: string): Promise<string> {
  if (!auditPolicies) {
    const rows = (
      await pool.query<{ type_name: string; audit_auto: string }>(
        "SELECT type_name, audit_auto FROM library_items WHERE kind = 'device' AND audit_auto IS NOT NULL",
      )
    ).rows;
    auditPolicies = { byType: new Map(rows.map((r) => [r.type_name, r.audit_auto])) };
  }
  return auditPolicies.byType.get(type) ?? "change";
}

/** A device whose write is an action in itself (library.json `writeIsAction`, or its own capabilities) - null: a state to hold. */
async function writeActionOf(device: DeviceRow): Promise<{ releaseValue: unknown } | null> {
  const { rows } = await pool.query<{ write_is_action: boolean | null; release_value: unknown }>(
    "SELECT write_is_action, release_value FROM library_items WHERE kind = 'device' AND type_name = $1",
    [device.type],
  );
  if (!rows[0]?.write_is_action && !device.capabilities.writeIsAction) return null;
  return { releaseValue: rows[0]?.release_value ?? null };
}

// on / non-zero vs off / zero / empty
const isOn = (v: unknown) => v !== null && v !== undefined && v !== false && v !== 0 && v !== "0" && v !== "" && v !== "false";

/** Whether an AUTO write from `previous` to `value` gets a log_command row under `policy`. */
function auditable(policy: string, previous: unknown, value: unknown): boolean {
  if (policy === "never") return false;
  if (policy === "transition") return isOn(previous) !== isOn(value);
  return JSON.stringify(previous) !== JSON.stringify(value);
}

// A simulation behind a real bus (2026-12-17, the Modbus plan's simulator): a node
// whose world is simulated but whose devices are physical -
// the demo's grid meter. The reading published is what the bus answers, not what
// was sent: the value takes the real path and back. Since 2026-12-21 (iot
// PLAN_SIMULATION.md) the value reaches the device as a real one's would - over
// the device emulator's own channel (the device-service encodes it for the line's
// emulator, the bus record's), not as a master's write: a real meter takes none to
// its measurements. A line without an emulator is real - the simulation can't set
// what a real device measures (the device-service's 409 is the error).
async function simulateOverBus(edgexName: string, resource: string, value: unknown): Promise<unknown> {
  await fieldWrite(edgexName, value);
  return (await readValue(edgexName, resource)).value;
}

// The device's value lives in this API's cache, not behind EdgeX: a virtual
// device (the demo's mass, a computed one) - every write to it goes through this
// API (the batch read's rule above, the detail view, the Data Logger).
function cacheIsSourceFor(row: { backend?: string | null }, resolved: string | null): boolean {
  return !resolved || row.backend === "virtual";
}

// A simulated reading's EdgeX write is due (config.simulatedEdgexSyncMs) -
// the reading itself is published every time (simulate-auto above).
// A device seen for the first time gets a random place in the period, so
// the hundreds of simulated devices don't all come due in the same second.
const lastEdgexSync = new Map<number, number>();
function edgexSyncDue(deviceId: number): boolean {
  const now = Date.now();
  const period = config.simulatedEdgexSyncMs;
  const last = lastEdgexSync.get(deviceId);
  if (last === undefined) {
    lastEdgexSync.set(deviceId, now - Math.random() * period);
    return period <= 0;
  }
  if (now - last < period) return false;
  lastEdgexSync.set(deviceId, now);
  return true;
}

export async function findDevice(id: string): Promise<DeviceRowWithNode | undefined> {
  const result = await pool.query<DeviceRowWithNode>(`${SELECT_DEVICE_WITH_NODE} WHERE d.id = $1`, [id]);
  return result.rows[0];
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && "code" in err && (err as { code: string }).code === "23505";
}


async function findDeviceListRow(id: string): Promise<DeviceListRow | undefined> {
  const result = await pool.query<DeviceListRow>(
    `${SELECT_DEVICE_LIST_BASE} WHERE d.id = $1 GROUP BY d.id, n.name, n.simulated, li.icon_path`,
    [id],
  );
  return result.rows[0];
}

async function findDeviceByNodeAndName(nodeId: number, name: string): Promise<DeviceRowWithNode | undefined> {
  const result = await pool.query<DeviceRowWithNode>(
    `${SELECT_DEVICE_WITH_NODE} WHERE d.node_id = $1 AND d.name = $2`,
    [nodeId, name],
  );
  return result.rows[0];
}

async function findNode(id: number): Promise<NodeRow | undefined> {
  const result = await pool.query<NodeRow>("SELECT id, forbidden FROM nodes WHERE id = $1", [id]);
  return result.rows[0];
}

/**
 * Writes to EdgeX, translating a rejection (e.g. 405 "this resource is
 * read-only") into the matching HTTP status instead of letting it fall
 * through to Fastify's default 500 handler - an EdgeX 4xx reflects a bad
 * request, not a Devices API failure. Returns false (having already sent
 * the reply) on rejection, true on success.
 */
// A reply stand-in for the helpers that answer through `reply.code(...).send(...)` (requireEdgeXDevice,
// writeOrReject) when the caller collects the answer itself (applyAuto - one item of a batch).
function replyCapture() {
  let result: { code: number; body: unknown } = { code: 200, body: undefined };
  return {
    code(statusCode: number) {
      return {
        send(payload: unknown) {
          result = { code: statusCode, body: payload };
        },
      };
    },
    result: () => result,
  };
}

async function writeOrReject(
  reply: { code: (statusCode: number) => { send: (payload: unknown) => void } },
  edgexDeviceName: string,
  edgexResource: string | undefined,
  value: unknown,
): Promise<boolean> {
  if (!edgexResource) {
    reply.code(409).send({ error: "device has no edgexResource configured" });
    return false;
  }
  try {
    await writeValue(edgexDeviceName, edgexResource, value);
    return true;
  } catch (err) {
    if (err instanceof EdgeXError) {
      const status = err.status >= 400 && err.status < 500 ? err.status : 502;
      reply.code(status).send({ error: "EdgeX rejected the write", reason: err.message });
      return false;
    }
    throw err;
  }
}

export async function requireEdgeXDevice(
  id: string,
  reply: { code: (statusCode: number) => { send: (payload: unknown) => void } },
): Promise<(DeviceRowWithNode & { resolvedEdgexName: string }) | undefined> {
  const device = await findDevice(id);
  if (!device) {
    reply.code(404).send({ error: "device not found" });
    return undefined;
  }
  const resolvedEdgexName = resolveEdgexName(device);
  if (!resolvedEdgexName) {
    reply.code(409).send({ error: "device is not backed by EdgeX" });
    return undefined;
  }
  return { ...device, resolvedEdgexName };
}

/**
 * Model State Validator, node-scoped (AGENTS_TO_DO.md's 2026-07-27 Device/Node
 * refactor) - checks the written device's new value against its sibling
 * devices' *current* values on the same Node, per `nodes.forbidden`. A
 * device with no node has nothing to check against (a forbidden rule only
 * ever makes sense between devices sharing a physical assembly).
 */
export async function checkForbidden(
  device: DeviceRow,
  value: unknown,
  log: Pick<FastifyBaseLogger, "warn">,
): Promise<{ ok: true } | { ok: false; reason?: string }> {
  if (device.node_id === null) {
    return { ok: true };
  }

  const node = await findNode(device.node_id);
  const rules = node?.forbidden ?? [];
  if (rules.length === 0) {
    return { ok: true };
  }

  const nodeId = device.node_id;
  const currentValues: Record<string, unknown> = {};
  await Promise.all(
    devicesNeededFor(rules, device.name).map(async (name) => {
      const other = await findDeviceByNodeAndName(nodeId, name);
      const otherResolvedName = other ? resolveEdgexName(other) : null;
      if (!other || !otherResolvedName || !other.capabilities.edgexResource) {
        return;
      }
      const otherEdgexDeviceName = otherResolvedName;
      const otherEdgexResource = other.capabilities.edgexResource;
      currentValues[name] = await dualDevicesModel.resolveActiveValue(other.id, async () => {
        try {
          // a virtual / simulated device - its cached reading, as every other reader of it
          if (cacheIsSourceFor(other, otherResolvedName)) {
            const cached = await dualDevicesModel.getReading(other.id);
            if (cached) return cached.value;
          }
          return (await readValue(otherEdgexDeviceName, otherEdgexResource)).value;
        } catch (err) {
          log.warn({ err, device: name }, "Model State Validator: failed to read current value");
          return undefined;
        }
      });
    }),
  );

  return validateWrite(rules, device.name, value, currentValues);
}
