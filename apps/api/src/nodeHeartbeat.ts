// node.yaml's bus.heartbeat into a physical node's devices (PLAN_LIVENESS.md) - pure, kept apart from
// registry.ts (which reads the config on import) so it is tested alone.

/**
 * A physical node's devices' transport with the node type's heartbeat (node.yaml bus.heartbeat) - what
 * the installer gave wins (a node set up otherwise keeps its own values).
 */
export function withNodeHeartbeat(
  transport: Record<string, unknown> | null | undefined,
  heartbeat: { canId?: string | number; timeoutMs?: number } | undefined,
): Record<string, unknown> | null | undefined {
  if (!transport || !heartbeat?.timeoutMs) return transport;
  const out: Record<string, unknown> = { heartbeatTimeoutMs: String(heartbeat.timeoutMs), ...transport };
  if (heartbeat.canId !== undefined && out.type === "can" && out.heartbeatCanId === undefined) out.heartbeatCanId = String(heartbeat.canId);
  return out;
}
