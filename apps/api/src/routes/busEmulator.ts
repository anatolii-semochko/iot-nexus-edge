import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { pool } from "../db.js";
import { getEdgeXDeviceProtocols } from "../edgex.js";
import { fromDeviceService } from "./buses.js";
import { unitOf } from "../busUnits.js";

// An emulated bus's devices (iot PLAN_SIMULATION.md stage 3, 2026-12-21): the
// device emulator's line named by a bus record's `emulator` - each unit (a
// Modbus unit id, a CANopen node id, an MQTT node) with the devices it serves here and its
// fault; a person who simulates makes a unit fail as a real device does (no
// answer, an exception) and recover. The API only relays to the emulator - the
// line inside the stack's network is never reached from the browser.

interface EmulatorUnit {
  unit?: number;
  node?: number | string;
  addresses?: number;
  fault?: { mode: string; code?: number };
}

const emulatorTimeoutMs = () => config.edgex.deviceServiceTimeoutMs;

async function emulatorOf(
  id: number,
): Promise<{ link: string; transport: string; url: string } | null> {
  const { rows } = await pool.query<{
    link: string;
    transport: string;
    url: string | null;
  }>(
    "SELECT link, transport, settings->>'emulator' AS url FROM buses WHERE id = $1",
    [id],
  );
  const row = rows[0];
  return row?.url
    ? { link: row.link, transport: row.transport, url: row.url }
    : null;
}

export async function busEmulatorRoutes(app: FastifyInstance): Promise<void> {
  // the line's units, each with the devices of this bus at its address
  app.get<{ Params: { id: string } }>(
    "/buses/:id/emulator",
    async (request, reply) => {
      const bus = await emulatorOf(Number(request.params.id));
      if (!bus)
        return reply.code(404).send({ error: "the bus has no emulator" });
      let state: { units?: EmulatorUnit[]; nodes?: EmulatorUnit[] };
      try {
        const res = await fetch(bus.url, {
          signal: AbortSignal.timeout(emulatorTimeoutMs()),
        });
        if (!res.ok) throw new Error(`the emulator answered ${res.status}`);
        state = (await res.json()) as typeof state;
      } catch (err) {
        request.log.warn({ err, url: bus.url }, "bus emulator: not reachable");
        return reply.code(502).send({ error: "the emulator is not reachable" });
      }
      // this bus's devices - those the device-service serves over the link - by their address on it
      const links =
        (
          await fromDeviceService<{
            links?: { transport: string; link: string; devices?: string[] }[];
          }>("/api/v3/nexus/buses").catch(() => ({ links: [] }))
        ).links ?? [];
      const names = links
        .filter((l) => l.link === bus.link)
        .flatMap((l) => l.devices ?? []);
      const { rows } = await pool.query<{
        id: number;
        name: string;
        edgex_device_name: string;
      }>(
        "SELECT id, name, edgex_device_name FROM devices WHERE edgex_device_name = ANY($1::text[]) ORDER BY name",
        [names],
      );
      const byUnit = new Map<number | string, { id: number; name: string }[]>();
      await Promise.all(
        rows.map(async (d) => {
          const protocols = await getEdgeXDeviceProtocols(
            d.edgex_device_name,
          ).catch(() => null);
          const unit = unitOf(protocols?.transport);
          if (unit === null) return;
          byUnit.set(unit, [
            ...(byUnit.get(unit) ?? []),
            { id: d.id, name: d.name },
          ]);
        }),
      );
      const units = (state.units ?? state.nodes ?? []).map((u) => {
        const unit = u.unit ?? u.node ?? 0;
        return {
          unit,
          fault: u.fault ?? { mode: "none" },
          devices: byUnit.get(unit) ?? [],
        };
      });
      return { units };
    },
  );

  // a unit fails or recovers: { unit, mode: none | silent | exception (a CANopen node: cut, abort), code }
  app.post<{
    Params: { id: string };
    Body: { unit?: unknown; mode?: unknown; code?: unknown };
  }>("/buses/:id/emulator/fault", async (request, reply) => {
    const bus = await emulatorOf(Number(request.params.id));
    if (!bus) return reply.code(404).send({ error: "the bus has no emulator" });
    const { unit, mode, code } = request.body ?? {};
    const address =
      Number.isInteger(unit) ||
      (typeof unit === "string" && unit.trim() !== "");
    if (!address || typeof mode !== "string")
      return reply.code(400).send({ error: "a body {unit, mode, code?}" });
    const key = bus.transport === "modbus" ? "unit" : "node";
    const res = await fetch(`${bus.url}/fault`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        [key]: unit,
        mode,
        ...(code === undefined ? {} : { code }),
      }),
      signal: AbortSignal.timeout(emulatorTimeoutMs()),
    }).catch(() => null);
    if (!res)
      return reply.code(502).send({ error: "the emulator is not reachable" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return reply
        .code(400)
        .send({ error: body.error ?? `the emulator answered ${res.status}` });
    }
    request.log.info(
      { bus: bus.link, unit, mode, code },
      "bus emulator: a unit's fault set",
    );
    return reply.code(204).send();
  });
}
