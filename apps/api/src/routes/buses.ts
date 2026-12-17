import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { pool } from "../db.js";
import { scopeFilter } from "../access/scope.js";

// Communication -> Buses (2026-12-17, the Modbus plan's stage 1e): every bus
// link's traffic as the device-service counts it (a CAN interface, a Modbus
// TCP host or serial line - its /api/v3/nexus/buses route), with the
// devices served over each link resolved to this API's devices and nodes. A
// person limited to some instances sees only the links serving their devices.

interface Link {
  transport: string;
  link: string;
  up: boolean;
  received: number;
  sent: number;
  errors: number;
  counters?: Record<string, number>;
  lastLatencyMs?: number;
  lastActivity?: string;
  lastError?: string;
  lastErrorAt?: string;
  devices: string[];
}

interface DeviceRow {
  id: number;
  name: string;
  type: string;
  edgex_device_name: string;
  node_id: number | null;
  node_name: string | null;
}

export async function busRoutes(app: FastifyInstance): Promise<void> {
  app.get("/buses", async (request, reply) => {
    const url = config.edgex.deviceServiceUrl;
    if (!url) return { available: false, links: [] };

    let links: Link[];
    try {
      const res = await fetch(`${url}/api/v3/nexus/buses`, {
        signal: AbortSignal.timeout(config.edgex.deviceServiceTimeoutMs),
      });
      if (!res.ok) throw new Error(`device-service answered ${res.status}`);
      links = ((await res.json()) as { links?: Link[] }).links ?? [];
    } catch (err) {
      request.log.warn({ err }, "buses: the device-service is not reachable");
      return reply
        .code(502)
        .send({ error: "the device-service is not reachable" });
    }

    const names = [...new Set(links.flatMap((l) => l.devices ?? []))];
    const rows = names.length
      ? (
          await pool.query<DeviceRow>(
            `SELECT d.id, d.name, d.type, d.edgex_device_name, d.node_id, n.name AS node_name
             FROM devices d LEFT JOIN nodes n ON n.id = d.node_id
             WHERE d.edgex_device_name = ANY($1::text[]) OR d.edgex_device_name_simulated = ANY($1::text[])`,
            [names],
          )
        ).rows
      : [];
    const byName = new Map(rows.map((r) => [r.edgex_device_name, r]));
    const scope = await scopeFilter(request, "devices.view");

    const out = [];
    for (const l of links) {
      const devices = (l.devices ?? [])
        .map((n) => byName.get(n))
        .filter(
          (d): d is DeviceRow =>
            d !== undefined && (!scope || scope.device(d.id)),
        )
        .map((d) => ({
          id: d.id,
          name: d.name,
          type: d.type,
          nodeId: d.node_id,
          nodeName: d.node_name,
        }));
      // a limited person: only the links serving their devices
      if (scope && devices.length === 0) continue;
      out.push({ ...l, devices });
    }
    return { available: true, links: out };
  });
}
