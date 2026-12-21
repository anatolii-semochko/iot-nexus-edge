// Which EdgeX registrations no device uses (pure - tested alone; the reconcile is
// edgexAdminReconcile.ts). A registration of the device-service that no Nexus
// Edge device names - left over from an earlier binding (the -can- of a board
// that moved to CANopen, a simulated twin, a project's device list loaded into a
// stack that doesn't use its hardware) - is LOCKED (EdgeX's AdminState): the
// device-service then neither serves nor watches it, so a bus that isn't there
// doesn't fill the logs and the Buses page. One that a device names again is
// unlocked.

export interface AdminStateRow {
  name: string;
  adminState: string;
}

export function adminStateChanges(
  devices: AdminStateRow[],
  used: Set<string>,
): { lock: string[]; unlock: string[] } {
  const lock: string[] = [];
  const unlock: string[] = [];
  for (const d of devices) {
    if (used.has(d.name)) {
      if (d.adminState === "LOCKED") unlock.push(d.name);
    } else if (d.adminState !== "LOCKED") {
      lock.push(d.name);
    }
  }
  return { lock, unlock };
}
