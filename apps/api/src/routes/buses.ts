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

// One exchange of the live frame monitor (the device-service's
// /api/v3/nexus/buses/frames): a CAN frame, a Modbus request with its answer,
// an MQTT message.
interface Frame {
  seq: number;
  at: string;
  transport: string;
  link: string;
  dir: string;
  address: string;
  op?: string;
  data?: string;
  error?: string;
  latencyMs?: number;
  devices?: string[];
}

// The most records one read of the frame monitor returns.
const FRAMES_MAX = 500;

// The devices behind the device-service's EdgeX names (a physical device, or
// its simulated twin), by name.
async function devicesByEdgexName(
  names: string[],
): Promise<Map<string, DeviceRow>> {
  if (!names.length) return new Map();
  const rows = (
    await pool.query<
      DeviceRow & { edgex_device_name_simulated: string | null }
    >(
      `SELECT d.id, d.name, d.type, d.edgex_device_name, d.edgex_device_name_simulated, d.node_id, n.name AS node_name
       FROM devices d LEFT JOIN nodes n ON n.id = d.node_id
       WHERE d.edgex_device_name = ANY($1::text[]) OR d.edgex_device_name_simulated = ANY($1::text[])`,
      [names],
    )
  ).rows;
  const out = new Map<string, DeviceRow>();
  for (const r of rows) {
    out.set(r.edgex_device_name, r);
    if (r.edgex_device_name_simulated)
      out.set(r.edgex_device_name_simulated, r);
  }
  return out;
}

async function fromDeviceService<T>(path: string): Promise<T> {
  const res = await fetch(`${config.edgex.deviceServiceUrl}${path}`, {
    signal: AbortSignal.timeout(config.edgex.deviceServiceTimeoutMs),
  });
  if (!res.ok) throw new Error(`device-service answered ${res.status}`);
  return (await res.json()) as T;
}

export async function busRoutes(app: FastifyInstance): Promise<void> {
  app.get("/buses", async (request, reply) => {
    if (!config.edgex.deviceServiceUrl) return { available: false, links: [] };

    let links: Link[];
    try {
      links =
        (await fromDeviceService<{ links?: Link[] }>("/api/v3/nexus/buses"))
          .links ?? [];
    } catch (err) {
      request.log.warn({ err }, "buses: the device-service is not reachable");
      return reply
        .code(502)
        .send({ error: "the device-service is not reachable" });
    }

    const byName = await devicesByEdgexName([
      ...new Set(links.flatMap((l) => l.devices ?? [])),
    ]);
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

  // The live frame monitor: the records after `after` (the last seq the page
  // saw), at most `limit` newest, each with its devices resolved. A person
  // limited to some instances sees only the records of their devices.
  app.get<{ Querystring: { after?: string; limit?: string } }>(
    "/buses/frames",
    async (request, reply) => {
      if (!config.edgex.deviceServiceUrl)
        return { available: false, frames: [], last: 0, capacity: 0 };
      const after = Math.max(0, Math.trunc(Number(request.query.after) || 0));
      const limit = Math.min(
        FRAMES_MAX,
        Math.max(1, Math.trunc(Number(request.query.limit) || FRAMES_MAX)),
      );

      let body: { frames?: Frame[]; last?: number; capacity?: number };
      try {
        body = await fromDeviceService(
          `/api/v3/nexus/buses/frames?after=${after}&limit=${limit}`,
        );
      } catch (err) {
        request.log.warn(
          { err },
          "buses/frames: the device-service is not reachable",
        );
        return reply
          .code(502)
          .send({ error: "the device-service is not reachable" });
      }

      const frames = body.frames ?? [];
      const byName = await devicesByEdgexName([
        ...new Set(frames.flatMap((f) => f.devices ?? [])),
      ]);
      const scope = await scopeFilter(request, "devices.view");
      const out = [];
      for (const f of frames) {
        const devices = (f.devices ?? [])
          .map((n) => byName.get(n))
          .filter(
            (d): d is DeviceRow =>
              d !== undefined && (!scope || scope.device(d.id)),
          )
          .map((d) => ({
            id: d.id,
            name: d.name,
            nodeId: d.node_id,
            nodeName: d.node_name,
          }));
        if (scope && devices.length === 0) continue;
        out.push({ ...f, devices });
      }
      return {
        available: true,
        frames: out,
        last: body.last ?? 0,
        capacity: body.capacity ?? 0,
      };
    },
  );
}
