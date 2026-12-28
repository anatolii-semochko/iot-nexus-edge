// What the system shows as a device's value, held on the device (iot
// AGENTS_TO_DO.md 2026-12-28). A node that restarted, or missed a write while
// it was away, came back without its value: a person's MANUAL one was written
// only once, a process's AUTO one came with its next re-assert - up to a minute
// (ORCHESTRATOR_AUTO_REASSERT_MS), and a node that only lost its connection kept
// a released MANUAL value until then. Now:
// - as the device comes back (its EdgeX OperatingState UP - edgexPushBridge.ts)
//   its current value is written at once, in both modes. An AUTO value only while
//   its process keeps writing it (`config.autoValueFreshMs`) - a heater isn't
//   switched on for a process that no longer runs;
// - a MANUAL value is also written every `config.manualReassertMs`: a restart
//   shorter than the heartbeat's timeout never shows as DOWN. (AUTO - the
//   orchestrator does it.)
//
// Never for a device whose write is an action in itself (library.json
// `writeIsAction`, or the device's own capabilities) - a timed output would run
// once more.

import { config } from "./config.js";
import { pool } from "./db.js";
import { operatingStateOf } from "./deviceOperatingStates.js";
import { autoAgeMs, getState, type DeviceState } from "./dualDevicesModel.js";
import { writeValue } from "./edgex.js";
import { logger } from "./logger.js";
import { checkForbidden, findDevice } from "./routes/devices.js";

export interface HeldDevice {
  id: number;
  edgexName: string;
  resource: string;
}

export interface ReassertDeps {
  operatingState: (edgexName: string) => string | undefined;
  state: (deviceId: number) => Promise<DeviceState>;
  /** Its process still writes the AUTO value. */
  autoFresh: (deviceId: number) => boolean;
  /** The Model State Validator's word on the value - checked again: the node's other devices may have changed. */
  allowed: (deviceId: number, value: unknown) => Promise<boolean>;
  write: (edgexName: string, resource: string, value: unknown) => Promise<void>;
}

export type ReassertResult = "written" | "skipped" | "down" | "forbidden";

const same = (a: DeviceState, b: DeviceState) => a.mode === b.mode && JSON.stringify(a.active) === JSON.stringify(b.active);

/**
 * Writes the device's current value again - a MANUAL one, with `auto` a process's too. The state is read just before
 * the write and after it: changed or released while the old value was on its way - the current one goes last.
 */
export async function reassertValue(device: HeldDevice, deps: ReassertDeps, { auto = false } = {}): Promise<ReassertResult> {
  if (deps.operatingState(device.edgexName) === "DOWN") return "down";
  let written = false;
  let state = await deps.state(device.id);
  for (;;) {
    const wanted = state.mode === "MANUAL" || written || (auto && deps.autoFresh(device.id));
    if (!wanted || state.active === undefined) return written ? "written" : "skipped";
    if (!(await deps.allowed(device.id, state.active))) return "forbidden";
    // the check takes a moment - the state may have moved on meanwhile
    const now = await deps.state(device.id);
    if (same(state, now)) {
      await deps.write(device.edgexName, device.resource, state.active);
      written = true;
      const after = await deps.state(device.id);
      if (same(state, after)) return "written";
      state = after;
    } else {
      state = now;
    }
  }
}

const liveDeps: ReassertDeps = {
  operatingState: operatingStateOf,
  state: getState,
  autoFresh: (deviceId) => autoAgeMs(deviceId) <= config.autoValueFreshMs,
  allowed: async (deviceId, value) => {
    const device = await findDevice(String(deviceId));
    return device ? (await checkForbidden(device, value, logger)).ok : false;
  },
  write: async (edgexName, resource, value) => {
    await writeValue(edgexName, resource, value);
  },
};

/** The writable devices whose value is a state to hold - all, or one EdgeX registration's. */
async function heldDevices(edgexName?: string): Promise<HeldDevice[]> {
  const { rows } = await pool.query<HeldDevice>(
    `SELECT d.id, d.edgex_device_name AS "edgexName", d.capabilities ->> 'edgexResource' AS resource
       FROM devices d
       JOIN library_items li ON li.kind = 'device' AND li.type_name = d.type AND li.write_is_action = false
      WHERE d.edgex_device_name IS NOT NULL
        AND d.capabilities ->> 'edgexResource' IS NOT NULL
        AND COALESCE(d.capabilities ->> 'readOnly', 'false') <> 'true'
        AND COALESCE(d.capabilities ->> 'writeIsAction', 'false') <> 'true'
        AND ($1::text IS NULL OR d.edgex_device_name = $1)
      ORDER BY d.id`,
    [edgexName ?? null],
  );
  return rows;
}

async function reassertAll(devices: HeldDevice[], options: { auto?: boolean } = {}): Promise<number[]> {
  const written: number[] = [];
  // one after another - a slow bus isn't flooded
  for (const device of devices) {
    try {
      const result = await reassertValue(device, liveDeps, options);
      if (result === "written") written.push(device.id);
      if (result === "forbidden") logger.warn({ deviceId: device.id }, "value not written again: a forbidden state now");
    } catch (err) {
      logger.warn({ err, deviceId: device.id }, "value not written again - the next round tries");
    }
  }
  return written;
}

/** A device is back (OperatingState UP) - its current value at once, not at the next round. */
export async function reassertAfterReturn(edgexName: string): Promise<void> {
  const written = await reassertAll(await heldDevices(edgexName), { auto: true });
  if (written.length) logger.info({ edgexDevice: edgexName, deviceIds: written }, "device is back - its value written again");
}

export function startManualReassert(): void {
  if (config.manualReassertMs <= 0) return;
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    heldDevices()
      .then((devices) => reassertAll(devices))
      .catch((err: unknown) => logger.warn({ err }, "manual values: the round failed"))
      .finally(() => {
        running = false;
      });
  }, config.manualReassertMs);
}
