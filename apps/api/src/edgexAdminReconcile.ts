// The device-service's EdgeX registrations locked / unlocked by use (2026-12-21) -
// edgexAdminState.ts says why. Run at the API's start, after the projects'
// migrations (they move devices between registrations).

import { config } from "./config.js";
import { pool } from "./db.js";
import { adminStateChanges, type AdminStateRow } from "./edgexAdminState.js";
import { logger } from "./logger.js";

const BATCH = 50;

async function serviceDevices(): Promise<AdminStateRow[]> {
  const res = await fetch(
    `${config.edgex.coreMetadataUrl}/api/v3/device/service/name/${encodeURIComponent(config.edgex.deviceServiceName)}?limit=-1`,
  );
  if (!res.ok)
    throw new Error(`core-metadata: the service's devices: ${res.status}`);
  const body = (await res.json()) as {
    devices?: { name: string; adminState: string }[];
  };
  return (body.devices ?? []).map((d) => ({
    name: d.name,
    adminState: d.adminState,
  }));
}

async function setAdminState(
  names: string[],
  adminState: "LOCKED" | "UNLOCKED",
): Promise<void> {
  for (let i = 0; i < names.length; i += BATCH) {
    const res = await fetch(`${config.edgex.coreMetadataUrl}/api/v3/device`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        names
          .slice(i, i + BATCH)
          .map((name) => ({ apiVersion: "v3", device: { name, adminState } })),
      ),
    });
    if (!res.ok && res.status !== 207)
      throw new Error(`core-metadata: adminState ${adminState}: ${res.status}`);
  }
}

export async function reconcileEdgeXAdminStates(): Promise<void> {
  const [devices, rows] = await Promise.all([
    serviceDevices(),
    pool.query<{ edgex_device_name: string }>(
      "SELECT edgex_device_name FROM devices WHERE edgex_device_name IS NOT NULL",
    ),
  ]);
  const { lock, unlock } = adminStateChanges(
    devices,
    new Set(rows.rows.map((r) => r.edgex_device_name)),
  );
  if (unlock.length) await setAdminState(unlock, "UNLOCKED");
  if (lock.length) await setAdminState(lock, "LOCKED");
  if (lock.length || unlock.length)
    logger.info(
      { locked: lock.length, unlocked: unlock.length },
      "EdgeX registrations no device uses locked",
    );
}
