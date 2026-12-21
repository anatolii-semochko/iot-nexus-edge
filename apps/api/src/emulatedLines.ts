// The devices on emulated lines (iot PLAN_SIMULATION.md stage 5, 2026-12-21): a
// line whose bus record names a device emulator stands in for the real one, so a
// node the model reaches through such a line may be simulated - its world is the
// model's while Nexus Edge keeps talking to it over the bus exactly as to the real
// one. Some of its devices may stay on real lines - a real controller with an
// emulated plant (hardware in the loop: the demo oven's PLC reading an emulated
// probe); the model never writes those (a field write to a real line is refused). (The simulated twins did this before - a second, virtual EdgeX
// registration per device; gone - the line is the switch.) A device is known on a
// line once the device-service has served it there (its /buses links).

import { config } from "./config.js";
import { pool } from "./db.js";
import { fromDeviceService } from "./routes/buses.js";

let cached: { at: number; names: Set<string> } | null = null;

/** The EdgeX names of the devices the device-service serves over emulated lines. */
export async function emulatedDeviceNames(): Promise<Set<string>> {
  if (cached && Date.now() - cached.at < config.edgex.emulatedLinesCacheMs)
    return cached.names;
  const names = new Set<string>();
  if (config.edgex.deviceServiceUrl) {
    const [{ rows }, links] = await Promise.all([
      pool.query<{ transport: string; link: string }>(
        "SELECT transport, link FROM buses WHERE settings ? 'emulator'",
      ),
      fromDeviceService<{
        links?: { transport: string; link: string; devices?: string[] }[];
      }>("/api/v3/nexus/buses")
        .then((b) => b.links ?? [])
        .catch(() => null),
    ]);
    if (links === null) return cached?.names ?? names; // the device-service away - the last known
    // CANopen devices run on the CAN transport's links, whose records are "can"
    const emulated = new Set(
      rows.map(
        (r) => `${r.transport === "can" ? "can" : r.transport} ${r.link}`,
      ),
    );
    for (const l of links) {
      const t = l.transport === "canopen" ? "can" : l.transport;
      if (emulated.has(`${t} ${l.link}`))
        for (const d of l.devices ?? []) names.add(d);
    }
  }
  cached = { at: Date.now(), names };
  return names;
}

export { reachedByModel } from "./busUnits.js";
