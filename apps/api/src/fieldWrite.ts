// A simulation's value given to an emulated device (iot PLAN_SIMULATION.md): the
// device-service's field route encodes it by the device's own mapping and hands
// it to the device emulator of the device's line (the bus record's `emulator`) -
// never a master's write over the bus. 409 - a real line, 503 - the service has
// not read its bus records yet.

import { config } from "./config.js";

export class FieldWriteError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function fieldWrite(
  edgexName: string,
  value: unknown,
): Promise<void> {
  const res = await fetch(
    `${config.edgex.deviceServiceUrl}/api/v3/nexus/field`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device: edgexName, value }),
      signal: AbortSignal.timeout(config.edgex.deviceServiceTimeoutMs),
    },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new FieldWriteError(
      `field write to ${edgexName}: ${body.error ?? `device-service answered ${res.status}`}`,
      res.status,
    );
  }
}
