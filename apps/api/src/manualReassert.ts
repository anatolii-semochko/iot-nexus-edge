// A MANUAL value held on the device (iot AGENTS_TO_DO.md 2026-12-28). A
// process's AUTO value is written again every minute (the orchestrator's
// ORCHESTRATOR_AUTO_REASSERT_MS), a person's MANUAL one was written once - a
// node that restarted came back without it, while the UI still showed it as the
// device's value. Now it is written again as the device comes back (its EdgeX
// OperatingState UP - edgexPushBridge.ts) and every `config.manualReassertMs`:
// a restart shorter than the heartbeat's timeout never shows as DOWN.
//
// Never for a type whose write is an action in itself (library.json
// `writeIsAction` - a timed output would run once more).

import { config } from "./config.js";
import { pool } from "./db.js";
import { operatingStateOf } from "./deviceOperatingStates.js";
import { getState, type DeviceState } from "./dualDevicesModel.js";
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
  /** The Model State Validator's word on the value - checked again: the node's other devices may have changed. */
  allowed: (deviceId: number, value: unknown) => Promise<boolean>;
  write: (edgexName: string, resource: string, value: unknown) => Promise<void>;
}

export type ReassertResult = "written" | "not-manual" | "down" | "forbidden";

const same = (a: DeviceState, b: DeviceState) => a.mode === b.mode && JSON.stringify(a.active) === JSON.stringify(b.active);

/** Writes the device's MANUAL value again. A change by a person during the write wins - its value is written last. */
export async function reassertManual(device: HeldDevice, deps: ReassertDeps): Promise<ReassertResult> {
  if (deps.operatingState(device.edgexName) === "DOWN") return "down";
  let state = await deps.state(device.id);
  if (state.mode !== "MANUAL" || state.active === undefined) return "not-manual";
  for (;;) {
    if (state.active === undefined) return "written";
    if (!(await deps.allowed(device.id, state.active))) return "forbidden";
    // the check takes a moment - the state may have moved on meanwhile
    const now = await deps.state(device.id);
    if (!same(state, now)) {
      if (now.mode !== "MANUAL") return "not-manual"; // released before the write - its AUTO value is already written
      state = now;
      continue;
    }
    await deps.write(device.edgexName, device.resource, state.active);
    const after = await deps.state(device.id);
    if (same(state, after)) return "written";
    state = after; // changed or released while the old value was on its way - the current one goes last
    if (state.mode === "AUTO") {
      if (state.active !== undefined && (await deps.allowed(device.id, state.active))) {
        await deps.write(device.edgexName, device.resource, state.active);
      }
      return "written";
    }
  }
}

const liveDeps: ReassertDeps = {
  operatingState: operatingStateOf,
  state: getState,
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
        AND ($1::text IS NULL OR d.edgex_device_name = $1)
      ORDER BY d.id`,
    [edgexName ?? null],
  );
  return rows;
}

async function reassertAll(devices: HeldDevice[]): Promise<number[]> {
  const written: number[] = [];
  // one after another - a slow bus isn't flooded
  for (const device of devices) {
    try {
      const result = await reassertManual(device, liveDeps);
      if (result === "written") written.push(device.id);
      if (result === "forbidden") logger.warn({ deviceId: device.id }, "manual value not written again: a forbidden state now");
    } catch (err) {
      logger.warn({ err, deviceId: device.id }, "manual value not written again - the next round tries");
    }
  }
  return written;
}

/** A device is back (OperatingState UP) - its MANUAL value at once, not at the next round. */
export async function reassertAfterReturn(edgexName: string): Promise<void> {
  if (config.manualReassertMs <= 0) return;
  const written = await reassertAll(await heldDevices(edgexName));
  if (written.length) logger.info({ edgexDevice: edgexName, deviceIds: written }, "device is back - its manual value written again");
}

export function startManualReassert(): void {
  if (config.manualReassertMs <= 0) return;
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    heldDevices()
      .then(reassertAll)
      .catch((err: unknown) => logger.warn({ err }, "manual values: the round failed"))
      .finally(() => {
        running = false;
      });
  }, config.manualReassertMs);
}
