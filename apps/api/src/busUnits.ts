// A device's address on an emulated bus (routes/busEmulator.ts) - kept apart
// from the routes so it is testable without the API's config.

/** A device's place on its line - its Modbus unit id or its CANopen node id. */
export function unitOf(
  transport: Record<string, unknown> | undefined,
): number | null {
  const raw = transport?.unitId ?? transport?.nodeId;
  const n = Number(raw ?? (transport?.type === "modbus" ? 1 : NaN));
  return Number.isInteger(n) ? n : null;
}
