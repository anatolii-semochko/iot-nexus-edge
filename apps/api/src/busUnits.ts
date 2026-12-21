// A device's address on an emulated bus (routes/busEmulator.ts) - kept apart
// from the routes so it is testable without the API's config.

/** A device's place on its line - its Modbus unit id, its CANopen node id, its MQTT node. */
export function unitOf(
  transport: Record<string, unknown> | undefined,
): number | string | null {
  if (transport?.type === "mqtt")
    return typeof transport.node === "string" && transport.node
      ? transport.node
      : null;
  const raw = transport?.unitId ?? transport?.nodeId;
  const n = Number(raw ?? (transport?.type === "modbus" ? 1 : NaN));
  return Number.isInteger(n) ? n : null;
}

/** Whether the model reaches a node with these physical devices: one of them on an emulated line, or none at all. */
export function reachedByModel(
  devices: string[],
  emulated: Set<string>,
): boolean {
  return devices.length === 0 || devices.some((d) => emulated.has(d));
}
