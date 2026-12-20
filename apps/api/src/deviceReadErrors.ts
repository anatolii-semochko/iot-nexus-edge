// A physical device's last read failure (2026-12-20): set when a live read of its
// EdgeX registration fails (no answer on the bus, a timeout, an exception), cleared by
// the next good read. The Devices list shows such a device as an Error with the
// reason - the link's state, not only a value's age (Data Logger's overdue limit,
// which a device may not have). In memory: this process is the one reader, and after
// a restart the next read sets it again.

export interface DeviceReadError {
  message: string;
  // ISO time of the failed read
  at: string;
}

const MAX_MESSAGE = 300;
const errors = new Map<number, DeviceReadError>();

export function readErrorOf(deviceId: number): DeviceReadError | null {
  return errors.get(deviceId) ?? null;
}

/** Records the outcome of a live read - true when the device's error state changed. */
export function noteRead(deviceId: number, err: unknown | null): boolean {
  if (err === null) return errors.delete(deviceId);
  // an EdgeX error's own reason (edgex.ts edgexReason) - the device-service's words, not the wrapping
  const reason = (err as { reason?: string } | null)?.reason;
  const message = (reason || (err instanceof Error ? err.message : String(err))).slice(0, MAX_MESSAGE);
  const had = errors.get(deviceId);
  // A DOWN device (EdgeX OperatingState) is refused by the SDK itself - "OperatingState is DOWN"
  // says nothing new; the reason that brought it down stays (PLAN_LIVENESS.md).
  if (had && /OperatingState is DOWN/i.test(message)) return false;
  errors.set(deviceId, { message, at: new Date().toISOString() });
  return !had || had.message !== message;
}

export function forgetDevice(deviceId: number): void {
  errors.delete(deviceId);
}
