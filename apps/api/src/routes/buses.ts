import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { pool } from "../db.js";
import { scopeFilter } from "../access/scope.js";
import { BusError, checkBus, type BusSettings } from "../busSettings.js";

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
  // a serial line's speed and framing as it runs; the devices asking another
  line?: string;
  conflicts?: { device: string; line: string }[];
}

// A bus record (table buses, busSettings.ts) - a link's name and settings.
interface BusRow {
  id: number;
  name: string;
  transport: string;
  link: string;
  description: string | null;
  settings: BusSettings;
  updated_at: string;
}

const busOut = (b: BusRow) => ({
  id: b.id,
  name: b.name,
  transport: b.transport,
  link: b.link,
  description: b.description,
  ...b.settings,
  updatedAt: b.updated_at,
});

async function busRows(): Promise<BusRow[]> {
  return (
    await pool.query<BusRow>("SELECT * FROM buses ORDER BY transport, name")
  ).rows;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Error &&
    "code" in err &&
    (err as { code: string }).code === "23505"
  );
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

export async function fromDeviceService<T>(path: string): Promise<T> {
  const res = await fetch(`${config.edgex.deviceServiceUrl}${path}`, {
    signal: AbortSignal.timeout(config.edgex.deviceServiceTimeoutMs),
  });
  if (!res.ok) throw new Error(`device-service answered ${res.status}`);
  return (await res.json()) as T;
}

export async function busRoutes(app: FastifyInstance): Promise<void> {
  // The bus records - for the page and for the device-service (its token),
  // which puts their settings over what the devices' properties repeat.
  app.get("/buses/settings", async () => ({
    buses: (await busRows()).map(busOut),
  }));

  const save = async (
    id: number | null,
    body: unknown,
  ): Promise<{ code: number; body: unknown }> => {
    let bus;
    try {
      bus = checkBus((body ?? {}) as Record<string, unknown>);
    } catch (err) {
      if (err instanceof BusError)
        return { code: 400, body: { error: err.message } };
      throw err;
    }
    const params = [
      bus.name,
      bus.transport,
      bus.link,
      bus.description,
      JSON.stringify(bus.settings),
    ];
    try {
      const row =
        id === null
          ? (
              await pool.query<BusRow>(
                `INSERT INTO buses (name, transport, link, description, settings) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
                params,
              )
            ).rows[0]
          : (
              await pool.query<BusRow>(
                `UPDATE buses SET name = $1, transport = $2, link = $3, description = $4, settings = $5, updated_at = now()
                 WHERE id = $6 RETURNING *`,
                [...params, id],
              )
            ).rows[0];
      if (!row) return { code: 404, body: { error: "bus not found" } };
      return { code: id === null ? 201 : 200, body: busOut(row) };
    } catch (err) {
      if (isUniqueViolation(err))
        return {
          code: 409,
          body: { error: "a bus with this name, or for this link, exists" },
        };
      throw err;
    }
  };

  app.post("/buses/settings", async (request, reply) => {
    const r = await save(null, request.body);
    return reply.code(r.code).send(r.body);
  });

  app.put<{ Params: { id: string } }>(
    "/buses/settings/:id",
    async (request, reply) => {
      const r = await save(Number(request.params.id), request.body);
      return reply.code(r.code).send(r.body);
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/buses/settings/:id",
    async (request, reply) => {
      const res = await pool.query("DELETE FROM buses WHERE id = $1", [
        Number(request.params.id),
      ]);
      if (!res.rowCount)
        return reply.code(404).send({ error: "bus not found" });
      return reply.code(204).send();
    },
  );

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
      ...links.flatMap((l) => (l.conflicts ?? []).map((c) => c.device)),
    ]);
    const scope = await scopeFilter(request, "devices.view");
    // the records by their link; CANopen devices run on the CAN transport's links
    const records = await busRows();
    const recordOf = (l: Link) =>
      records.find((b) => b.transport === l.transport && b.link === l.link);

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
      const record = recordOf(l);
      const conflicts = (l.conflicts ?? []).map((c) => ({
        line: c.line,
        device: byName.get(c.device)?.name ?? c.device,
      }));
      out.push({
        ...l,
        devices,
        conflicts,
        bus: record ? busOut(record) : null,
      });
    }
    // the records no device has used yet - their links without traffic
    if (!scope) {
      for (const b of records) {
        if (links.some((l) => l.transport === b.transport && l.link === b.link))
          continue;
        out.push({
          transport: b.transport,
          link: b.link,
          up: false,
          idle: true,
          received: 0,
          sent: 0,
          errors: 0,
          devices: [],
          conflicts: [],
          bus: busOut(b),
        });
      }
    }
    return { available: true, links: out };
  });

  // The live frame monitor: the records after `after` (the last seq the page
  // saw), at most `limit` newest, each with its devices resolved. A person
  // limited to some instances sees only the records of their devices.
  // `transport` / `link` / `deviceId` narrow it in the device-service, before
  // the limit (2026-12-20) - a rarely read device's exchanges are found
  // however busy the other links are.
  app.get<{
    Querystring: {
      after?: string;
      limit?: string;
      transport?: string;
      link?: string;
      deviceId?: string;
    };
  }>("/buses/frames", async (request, reply) => {
    if (!config.edgex.deviceServiceUrl)
      return { available: false, frames: [], last: 0, capacity: 0 };
    const after = Math.max(0, Math.trunc(Number(request.query.after) || 0));
    const limit = Math.min(
      FRAMES_MAX,
      Math.max(1, Math.trunc(Number(request.query.limit) || FRAMES_MAX)),
    );

    const query = new URLSearchParams({
      after: String(after),
      limit: String(limit),
    });
    if (request.query.transport)
      query.set("transport", request.query.transport);
    if (request.query.link) query.set("link", request.query.link);
    if (request.query.deviceId) {
      // the device's EdgeX registrations - its own and its simulated twin's
      const row = (
        await pool.query<{
          edgex_device_name: string | null;
          edgex_device_name_simulated: string | null;
        }>(
          "SELECT edgex_device_name, edgex_device_name_simulated FROM devices WHERE id = $1",
          [Number(request.query.deviceId) || 0],
        )
      ).rows[0];
      const names = [
        row?.edgex_device_name,
        row?.edgex_device_name_simulated,
      ].filter((n): n is string => !!n);
      if (names.length === 0)
        return { available: true, frames: [], last: 0, capacity: 0 };
      query.set("devices", names.join(","));
    }

    let body: { frames?: Frame[]; last?: number; capacity?: number };
    try {
      body = await fromDeviceService(`/api/v3/nexus/buses/frames?${query}`);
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
  });
}
