/**
 * "sparkplug-b" process kind - API side (iot AGENTS_TO_DO.md 2026-12-18, the Modbus plan's stage 2, the second
 * adapter of the interface-service): one Sparkplug B edge node's map (configSchemas.ts checks config edits). The
 * service (apps/interface-service, internal/sparkplug) publishes it on SPARKPLUG_BROKER_URL - NBIRTH / DBIRTH with
 * every metric's name and alias, NDATA / DDATA by exception, NDEATH as the session's Will - and turns a host's NCMD /
 * DCMD into the devices' commands as the person the process acts for (`X-Acting-Process`).
 */

// a Sparkplug id: no MQTT wildcards or level separator
const ID = { type: "string", minLength: 1, maxLength: 60, pattern: "^[^+/#]+$" };

const TAG = {
  type: "object",
  properties: {
    // the metric's name - a "/" makes folders in a host ("Power/L1"); unique within its device
    name: { title: "Metric", type: "string", minLength: 1, maxLength: 120 },
    deviceId: { title: "Device", type: "integer", minimum: 1 },
    // the Sparkplug device it is published under (DBIRTH / DDATA); none - a metric of the edge node itself
    device: { ...ID, title: "Sparkplug device" },
    // a host may write it with a command (only with `commands` on)
    write: { title: "Writable", type: "boolean", default: false },
    description: { title: "Description", type: "string", maxLength: 200 },
  },
  required: ["name", "deviceId"],
  additionalProperties: false,
};

const CONFIG_SCHEMA = {
  title: "Sparkplug B Edge Node config",
  description:
    "One Sparkplug B edge node: its group and node id, the device values it publishes as metrics (under the node or its devices), and which of them a host may command",
  type: "object",
  // the Settings popup builds its form from this schema (apps/ui SchemaConfigSection)
  "x-ui": "form",
  properties: {
    groupId: { ...ID, title: "Group ID" },
    edgeNodeId: { ...ID, title: "Edge node ID" },
    // the master switch for a host's NCMD / DCMD writes; off - every command is refused (the rebirth request still works)
    commands: { title: "Commands from a host", type: "boolean", default: false },
    tags: { title: "Metrics", type: "array", maxItems: 1000, items: TAG },
  },
  required: ["groupId", "edgeNodeId"],
  additionalProperties: false,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the API's plugin context types live in apps/api, not importable from a package
export default async function sparkplugApi(_app: any, ctx: any): Promise<void> {
  ctx.registerConfigSchema?.("sparkplug-b", CONFIG_SCHEMA);
}
