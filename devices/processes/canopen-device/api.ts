/**
 * "canopen-device" process kind - API side (iot AGENTS_TO_DO.md 2026-12-18, the CANopen step): one CANopen node's
 * object dictionary (configSchemas.ts checks config edits). The interface-service (apps/interface-service,
 * internal/canopen) puts it on the named bus ("can0", or the software bus "tcp://can-hub:7000"): the tags as objects of
 * the manufacturer area (0x2000-0x5FFF) over expedited SDO, TPDO1 with the chosen tags, NMT, the heartbeat; its EDS
 * at GET /interfaces/canopen/:id/eds. An SDO download -> the device's command as the person the process acts for.
 */

const TAG = {
  type: "object",
  properties: {
    name: { title: "Name", type: "string", minLength: 1, maxLength: 60 },
    deviceId: { title: "Device", type: "integer", minimum: 1 },
    // the object: index in the manufacturer area ("0x2001"), subindex (0 - a plain variable; above - a record's field)
    index: { title: "Index", type: "string", pattern: "^0[xX](2|3|4|5)[0-9a-fA-F]{3}$" },
    subindex: { title: "Subindex", type: "integer", minimum: 0, maximum: 254, default: 0 },
    dataType: { title: "Data type", enum: ["bool", "int8", "uint8", "int16", "uint16", "int32", "uint32", "real32"], default: "real32" },
    // raw = value / scale (an INTEGER16 in 0.1: scale 0.1)
    scale: { title: "Scale", type: "number", not: { const: 0 }, default: 1 },
    // a master may write it (only with `writes` on)
    write: { title: "Writable", type: "boolean", default: false },
    description: { title: "Description", type: "string", maxLength: 200 },
  },
  required: ["name", "deviceId", "index"],
  additionalProperties: false,
};

const CONFIG_SCHEMA = {
  title: "CANopen Device config",
  description:
    "One CANopen node: its bus and node id, the device values as objects of its dictionary, the values its TPDO sends, which a master may write",
  type: "object",
  // the Settings popup builds its form from this schema (apps/ui SchemaConfigSection)
  "x-ui": "form",
  properties: {
    // a SocketCAN interface ("can0") or the software bus ("tcp://can-hub:7000")
    bus: { title: "Bus", type: "string", minLength: 1, maxLength: 120 },
    nodeId: { title: "Node ID", type: "integer", minimum: 1, maximum: 127 },
    heartbeatMs: { title: "Heartbeat, ms", type: "integer", minimum: 50, maximum: 65535, default: 1000 },
    // the master switch for SDO writes from outside; off - every write is refused (abort 0x06010002)
    writes: { title: "Writes from outside", type: "boolean", default: false },
    // TPDO1 (COB-ID 0x180 + node id): the tags it carries (at most 8 bytes), sent every periodMs while operational
    tpdo: {
      title: "TPDO1",
      type: "object",
      properties: {
        periodMs: { title: "Period, ms", type: "integer", minimum: 10, maximum: 65535, default: 1000 },
        // the objects it sends - chosen from this node's own tags (by name)
        tags: { title: "Values it sends", type: "array", maxItems: 8, items: { type: "string" }, "x-choices": "tags" },
      },
      additionalProperties: false,
    },
    tags: { title: "Objects", type: "array", maxItems: 500, items: TAG },
  },
  required: ["bus", "nodeId"],
  additionalProperties: false,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the API's plugin context types live in apps/api, not importable from a package
export default async function canopenDeviceApi(_app: any, ctx: any): Promise<void> {
  ctx.registerConfigSchema?.("canopen-device", CONFIG_SCHEMA);
}
