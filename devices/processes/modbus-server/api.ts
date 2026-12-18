/**
 * "modbus-server" process kind - API side (iot AGENTS_TO_DO.md 2026-12-18, the Modbus plan's stage 2): the
 * export map's schema (configSchemas.ts - config edits are checked against it). The service that serves it is
 * apps/interface-service (Go): it reads every modbus-server process's config, answers a Modbus TCP client from
 * the devices' values and turns a client's write into the device's command (PUT /devices/:id) as the person
 * the process acts for (`X-Acting-Process`) - the rights, the command log and the interlocks of a person's
 * command. One process - one unit id on the service's port.
 */

const TAG = {
  type: "object",
  properties: {
    // a name the SCADA engineer reads in the exported list (unique in the map)
    name: { title: "Name", type: "string", minLength: 1, maxLength: 60 },
    deviceId: { title: "Device", type: "integer", minimum: 1 },
    // holding / input - 16-bit registers; coil / discrete - one bit (a boolean device)
    table: { title: "Table", enum: ["holding", "input", "coil", "discrete"], default: "holding" },
    // the 0-based protocol address (the "40001"-style reference numbers are not used)
    register: { title: "Register", type: "integer", minimum: 0, maximum: 65535 },
    rawType: { title: "Raw type", enum: ["int16", "uint16", "int32", "uint32", "float32"], default: "float32" },
    // big - the high word first (the common default), little - the low word first
    wordOrder: { title: "Word order", enum: ["big", "little"], default: "big" },
    // raw = value / scale (e.g. 0.1 - a temperature of 21.5 is exported as 215 in an int16)
    scale: { title: "Scale", type: "number", not: { const: 0 }, default: 1 },
    // a client may write it (holding / coil only, and only with `writes` on)
    write: { title: "Writable", type: "boolean", default: false },
    description: { title: "Description", type: "string", maxLength: 200 },
  },
  required: ["name", "deviceId", "register"],
  additionalProperties: false,
};

const CONFIG_SCHEMA = {
  title: "Modbus TCP Server config",
  description:
    "The export map: which device values a Modbus TCP client (a SCADA, a PLC, a BMS) sees at which registers of this process's unit id, and which of them it may write",
  type: "object",
  // the Settings popup builds its form from this schema (apps/ui SchemaConfigSection)
  "x-ui": "form",
  properties: {
    // the unit id this map answers to on the service's port (several processes - several unit ids)
    unitId: { title: "Unit ID", type: "integer", minimum: 1, maximum: 247, default: 1 },
    // the master switch for writes from outside; off - every write is refused with exception 01
    writes: { title: "Writes from outside", type: "boolean", default: false },
    tags: { title: "Tags", type: "array", maxItems: 500, items: TAG },
  },
  additionalProperties: false,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the API's plugin context types live in apps/api, not importable from a package
export default async function modbusServerApi(_app: any, ctx: any): Promise<void> {
  ctx.registerConfigSchema?.("modbus-server", CONFIG_SCHEMA);
}
