import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { pool } from "../db.js";
import { scopeFilter } from "../access/scope.js";

// Communication -> Interfaces (2026-12-18, the Modbus plan's stage 2): Nexus
// Edge seen from outside - the interface-service's adapters (the Modbus TCP
// server today) with their export maps, the clients seen, the recent writes
// from outside (done or refused), as the service's /status reports them; the
// writes' devices resolved to names. A person limited to some instances sees
// only the writes on their devices.

interface Write {
  at: string;
  client: string;
  processId: number;
  unitId: number;
  tag?: string;
  deviceId?: number;
  table: string;
  register: number;
  value?: unknown;
  error?: string;
}

interface Adapter {
  kind: string;
  listen: string;
  up: boolean;
  maps: { processId: number }[];
  clients: unknown[];
  writes: Write[];
}

export async function interfaceRoutes(app: FastifyInstance): Promise<void> {
  // A CANopen node's EDS (the interface-service builds it from the canopen-device process's map) - a file for a
  // PLC's or a configuration tool's import.
  app.get<{ Params: { id: string } }>(
    "/interfaces/canopen/:id/eds",
    async (request, reply) => {
      const url = config.edgex.interfaceServiceUrl;
      const id = Number(request.params.id);
      if (!url || !Number.isInteger(id))
        return reply.code(404).send({ error: "no such CANopen node" });
      let res: Response;
      try {
        res = await fetch(`${url}/canopen/eds/${id}`, {
          signal: AbortSignal.timeout(config.edgex.deviceServiceTimeoutMs),
        });
      } catch (err) {
        request.log.warn(
          { err },
          "interfaces: the interface-service is not reachable",
        );
        return reply
          .code(502)
          .send({ error: "the interface-service is not reachable" });
      }
      if (!res.ok)
        return reply.code(404).send({ error: "no such CANopen node" });
      return reply
        .header("Content-Type", "text/plain; charset=utf-8")
        .header(
          "Content-Disposition",
          `attachment; filename="nexus-edge-process-${id}.eds"`,
        )
        .send(await res.text());
    },
  );

  app.get("/interfaces", async (request, reply) => {
    const url = config.edgex.interfaceServiceUrl;
    if (!url) return { available: false, adapters: [] };

    let adapters: Adapter[];
    try {
      const res = await fetch(`${url}/status`, {
        signal: AbortSignal.timeout(config.edgex.deviceServiceTimeoutMs),
      });
      if (!res.ok) throw new Error(`interface-service answered ${res.status}`);
      adapters =
        ((await res.json()) as { adapters?: Adapter[] }).adapters ?? [];
    } catch (err) {
      request.log.warn(
        { err },
        "interfaces: the interface-service is not reachable",
      );
      return reply
        .code(502)
        .send({ error: "the interface-service is not reachable" });
    }

    const deviceIds = [
      ...new Set(
        adapters.flatMap((a) =>
          a.writes.map((w) => w.deviceId).filter((id): id is number => !!id),
        ),
      ),
    ];
    const processIds = [
      ...new Set(adapters.flatMap((a) => a.maps.map((m) => m.processId))),
    ];
    const devices = deviceIds.length
      ? (
          await pool.query<{ id: number; name: string }>(
            "SELECT id, name FROM devices WHERE id = ANY($1::int[])",
            [deviceIds],
          )
        ).rows
      : [];
    const processes = processIds.length
      ? (
          await pool.query<{
            id: number;
            name: string;
            acts_as: string | null;
          }>(
            `SELECT p.id, p.name, u.username AS acts_as FROM processes p LEFT JOIN users u ON u.id = p.acts_as_user_id
           WHERE p.id = ANY($1::int[])`,
            [processIds],
          )
        ).rows
      : [];
    const deviceName = new Map(devices.map((d) => [d.id, d.name]));
    const processOf = new Map(processes.map((p) => [p.id, p]));
    const scope = await scopeFilter(request, "devices.view");

    return {
      available: true,
      adapters: adapters.map((a) => ({
        ...a,
        maps: a.maps.map((m) => ({
          ...m,
          processName: processOf.get(m.processId)?.name ?? null,
          actsAs: processOf.get(m.processId)?.acts_as ?? null,
        })),
        writes: a.writes
          .filter(
            (w) =>
              !scope || (w.deviceId !== undefined && scope.device(w.deviceId)),
          )
          .map((w) => ({
            ...w,
            deviceName: w.deviceId
              ? (deviceName.get(w.deviceId) ?? null)
              : null,
            processName: processOf.get(w.processId)?.name ?? null,
          })),
      })),
    };
  });
}
