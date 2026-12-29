// The devices of a physical node get its heartbeat in EdgeX (PLAN_LIVENESS.md, 2026-12-20): the
// node's own `bus_config.heartbeat` or its type's node.yaml `bus.heartbeat` - { canId, timeoutMs }, as
// CiA 301's heartbeat consumer sees it - into each device's transport (heartbeatCanId /
// heartbeatTimeoutMs), where the device-service watches it and sets the OperatingState. Run at start:
// EdgeX never updates an existing device's protocols from its yaml, so a node installed before (the
// demo's, a project's on its Pi) gets it here - only what is missing, what an installer set stays.
// The TPDO of a CANopen node's sample numbers (bus.samples) the same way (samplesPdo).

import { pool } from "./db.js";
import { getEdgeXDeviceProtocols, updateEdgeXDeviceProtocols } from "./edgex.js";
import { logger } from "./logger.js";
import { withNodeHeartbeat, withNodeSamples } from "./nodeHeartbeat.js";
import { nodeTypeOf } from "./registry.js";

type Heartbeat = { canId?: string | number; timeoutMs?: number };

export async function reconcileNodeHeartbeats(): Promise<void> {
  const { rows } = await pool.query<{ type: string; bus_config: { heartbeat?: Heartbeat } | null; edgex_device_name: string }>(
    `SELECT n.type, n.bus_config, d.edgex_device_name FROM nodes n JOIN devices d ON d.node_id = n.id
     WHERE d.backend = 'physical' AND d.edgex_device_name IS NOT NULL`,
  );
  const typeBus = new Map<string, { heartbeat?: Heartbeat; samples?: { tpdo?: number } } | undefined>();
  let updated = 0;
  for (const row of rows) {
    if (!typeBus.has(row.type)) {
      const nodeType = await nodeTypeOf(row.type).catch(() => null);
      typeBus.set(row.type, nodeType?.bus);
    }
    const heartbeat = row.bus_config?.heartbeat ?? typeBus.get(row.type)?.heartbeat;
    const samples = typeBus.get(row.type)?.samples;
    if (!heartbeat?.timeoutMs && !samples?.tpdo) continue;
    try {
      const protocols = await getEdgeXDeviceProtocols(row.edgex_device_name);
      const transport = protocols?.transport;
      if (!protocols || !transport || (transport.type !== "can" && transport.type !== "canopen")) continue;
      const next = withNodeSamples(withNodeHeartbeat(transport, heartbeat), samples)!;
      // nothing missing - left alone (key order aside; an update would make the device-service reload it)
      if (Object.keys(next).every((k) => String(next[k]) === String(transport[k]))) continue;
      await updateEdgeXDeviceProtocols(row.edgex_device_name, { ...protocols, transport: next });
      updated += 1;
    } catch (err) {
      logger.warn({ err, device: row.edgex_device_name }, "node heartbeat: could not set it on the device");
    }
  }
  if (updated) logger.info({ devices: updated }, "node heartbeat set on devices");
}
