// The bus records' rules (Communication -> Buses, 2026-12-18; table buses):
// a record names a link exactly as the device-service names it - the transport
// and its link - and holds the settings that transport takes per link. Only
// Modbus has any today: a request's timeout, its retries, a pause after each
// answer (a slow device), and a serial line's speed and framing. CAN's bit rate
// is the operating system's (ip link), MQTT's broker is the service's own -
// their records are a name and a description. Any bus may name its emulator
// (2026-12-21, iot PLAN_SIMULATION.md): the URL of the device emulator's line
// standing in for its devices - a simulation then gives them their values over
// the emulator's own channel; no emulator - a real line.

export const BUS_TRANSPORTS = ["modbus", "can", "mqtt"] as const;
export type BusTransport = (typeof BUS_TRANSPORTS)[number];

export interface BusSettings {
  timeoutMs?: number;
  retries?: number;
  gapMs?: number;
  baud?: number;
  parity?: "N" | "E" | "O";
  stopBits?: 1 | 2;
  emulator?: string;
}

export interface BusInput {
  name?: unknown;
  transport?: unknown;
  link?: unknown;
  description?: unknown;
  settings?: unknown;
}

export interface Bus {
  name: string;
  transport: BusTransport;
  link: string;
  description: string | null;
  settings: BusSettings;
}

export class BusError extends Error {}

// [key, min, max] - the integer settings and their ranges
const INTS: [keyof BusSettings, number, number][] = [
  ["timeoutMs", 50, 60000],
  ["retries", 0, 10],
  ["gapMs", 0, 10000],
  ["baud", 300, 1000000],
];
const RTU_ONLY: (keyof BusSettings)[] = ["baud", "parity", "stopBits"];

/**
 * A link as the device-service names it: Modbus "tcp://host:port" (the port
 * defaults to 502), "rtuovertcp://host:port" (an RS-485 line behind a serial
 * device server - RTU frames over TCP) or "rtu://<serial port>" (a bare "/dev/..." is taken as
 * one); CAN - the interface or the hub ("can0", "tcp://can-hub:7000"); MQTT -
 * the broker's URL.
 */
export function normalizeLink(transport: BusTransport, raw: string): string {
  const link = raw.trim();
  if (!link) throw new BusError("link is required");
  if (/\s/.test(link)) throw new BusError("a link has no spaces");
  if (transport !== "modbus") return link;
  if (link.startsWith("/")) return `rtu://${link}`;
  const rtu = /^rtu:\/\/(\/.+)$/.exec(link);
  if (rtu) return `rtu://${rtu[1]}`;
  const tcp = /^(?:(tcp|rtuovertcp):\/\/)?(\[[^\]]+\]|[^:/]+)(?::(\d+))?$/.exec(
    link,
  );
  if (!tcp)
    throw new BusError(
      'a Modbus link is "tcp://host:port", "rtuovertcp://host:port" or "rtu:///dev/ttyUSB0"',
    );
  const port = tcp[3] === undefined ? 502 : Number(tcp[3]);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new BusError("the port is 1..65535");
  return `${tcp[1] ?? "tcp"}://${tcp[2]}:${port}`;
}

/** The settings a link takes - unknown keys and settings of another transport or mode refused. */
export function checkSettings(
  transport: BusTransport,
  link: string,
  raw: unknown,
): BusSettings {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw))
    throw new BusError("settings is an object");
  const input = raw as Record<string, unknown>;
  const out: BusSettings = {};
  const rtu = link.startsWith("rtu://");
  for (const [key, value] of Object.entries(input)) {
    if (value === null || value === undefined || value === "") continue;
    if (key === "emulator") {
      out.emulator = checkEmulator(value);
      continue;
    }
    if (transport !== "modbus")
      throw new BusError(`a ${transport} bus has no settings (${key})`);
    if (RTU_ONLY.includes(key as keyof BusSettings) && !rtu)
      throw new BusError(`${key} is a serial line's (rtu://) setting`);
    const int = INTS.find(([k]) => k === key);
    if (int) {
      const n = Number(value);
      if (!Number.isInteger(n) || n < int[1] || n > int[2])
        throw new BusError(`${key} is an integer ${int[1]}..${int[2]}`);
      (out as Record<string, number>)[key] = n;
    } else if (key === "parity") {
      const p = String(value).toUpperCase();
      if (p !== "N" && p !== "E" && p !== "O")
        throw new BusError("parity is N, E or O");
      out.parity = p;
    } else if (key === "stopBits") {
      const n = Number(value);
      if (n !== 1 && n !== 2) throw new BusError("stopBits is 1 or 2");
      out.stopBits = n;
    } else {
      throw new BusError(`unknown setting ${key}`);
    }
  }
  return out;
}

/** An emulator's line URL: http(s), a host, a path - no credentials, query or fragment. */
export function checkEmulator(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new BusError(
      "emulator is a URL (http://device-emulator:8090/lines/grid)",
    );
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new BusError(
      "emulator is an http(s) URL without credentials, query or fragment",
    );
  return text.replace(/\/+$/, "");
}

/** A record from a request's body - its parts checked and normalized. */
export function checkBus(input: BusInput): Bus {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) throw new BusError("name is required");
  if (!BUS_TRANSPORTS.includes(input.transport as BusTransport))
    throw new BusError(`transport is ${BUS_TRANSPORTS.join(", ")}`);
  const transport = input.transport as BusTransport;
  if (typeof input.link !== "string") throw new BusError("link is required");
  const link = normalizeLink(transport, input.link);
  const description =
    typeof input.description === "string" && input.description.trim()
      ? input.description.trim()
      : null;
  return {
    name,
    transport,
    link,
    description,
    settings: checkSettings(transport, link, input.settings),
  };
}
