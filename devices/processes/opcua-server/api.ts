/**
 * "opcua-server" process kind - API side (iot AGENTS_TO_DO.md 2026-12-18, the Modbus plan's stage 2, the third
 * adapter of the interface-service): one process's part of the OPC UA address space (configSchemas.ts checks config
 * edits). The service (apps/interface-service, internal/opcua) serves it on OPCUA_LISTEN_PORT - a folder under the
 * namespace OPCUA_NAMESPACE_URI, the tags as variables (Double / Boolean / String), Browse, Read, subscriptions; a
 * client's Write -> the device's command as the person the process acts for (`X-Acting-Process`).
 */

const TAG = {
  type: "object",
  properties: {
    // the variable's path under the process's folder - "/" makes subfolders ("GridMeter/Power")
    name: { title: "Variable", type: "string", minLength: 1, maxLength: 120, pattern: "^[^/]+(/[^/]+)*$" },
    deviceId: { title: "Device", type: "integer", minimum: 1 },
    // a client may write it (only with `writes` on)
    write: { title: "Writable", type: "boolean", default: false },
    // shown in the variable's description ("kW")
    unit: { title: "Unit", type: "string", maxLength: 20 },
    description: { title: "Description", type: "string", maxLength: 200 },
  },
  required: ["name", "deviceId"],
  additionalProperties: false,
};

const CONFIG_SCHEMA = {
  title: "OPC UA Server config",
  description:
    "One folder of the OPC UA server's Nexus Edge namespace: the device values a client (a SCADA, an MES, a PLC) browses, reads and subscribes to, and which of them it may write",
  type: "object",
  // the Settings popup builds its form from this schema (apps/ui SchemaConfigSection)
  "x-ui": "form",
  properties: {
    // the folder's name under the namespace's Objects (default - the process's name)
    folder: { title: "Folder", type: "string", maxLength: 60 },
    // the master switch for writes from outside; off - every write is refused (BadNotWritable)
    writes: { title: "Writes from outside", type: "boolean", default: false },
    tags: { title: "Variables", type: "array", maxItems: 1000, items: TAG },
  },
  additionalProperties: false,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the API's plugin context types live in apps/api, not importable from a package
export default async function opcuaServerApi(_app: any, ctx: any): Promise<void> {
  ctx.registerConfigSchema?.("opcua-server", CONFIG_SCHEMA);
}
