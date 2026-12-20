// Every EdgeX device's OperatingState (PLAN_LIVENESS.md, stage 5) - the one
// liveness signal of a device: UP / DOWN as the device-service decided it
// (the SDK's AllowedFails for a device that stops answering, a transport's
// heartbeat consumer, an MQTT node's Last Will). Loaded from core-metadata
// once at start, then kept current by its system events (both in
// edgexPushBridge.ts). A node's state is drawn from its devices' here - no
// ticks, no counters of its own. Pure - no I/O.

const states = new Map<string, string>();

export function operatingStateOf(edgexDeviceName: string): string | undefined {
  return states.get(edgexDeviceName);
}

/** Records a device's state - true when it changed. */
export function setOperatingState(edgexDeviceName: string, state: string): boolean {
  if (states.get(edgexDeviceName) === state) return false;
  states.set(edgexDeviceName, state);
  return true;
}

export function forgetOperatingState(edgexDeviceName: string): void {
  states.delete(edgexDeviceName);
}

export type NodeLiveness = "ok" | "warning" | "error";

/**
 * A node's liveness from its physical devices' states: all of them DOWN - the
 * node is lost (error), some - degraded (warning); none known - ok (nothing to
 * judge: a simulated node, a node without physical devices).
 */
export function nodeLivenessOf(edgexDeviceNames: string[]): { level: NodeLiveness; down: number; total: number } {
  const known = edgexDeviceNames.map((n) => states.get(n)).filter((s): s is string => s !== undefined);
  const down = known.filter((s) => s === "DOWN").length;
  const level: NodeLiveness = known.length === 0 || down === 0 ? "ok" : down === known.length ? "error" : "warning";
  return { level, down, total: known.length };
}
