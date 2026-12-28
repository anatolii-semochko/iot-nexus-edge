// EdgeX message-bus bridge for device pushes (AGENTS.md section 80).
//
// A device that publishes on its own (an MQTT node's `state` topic today)
// reaches EdgeX as an async reading - device-service tags every such event
// `nexusPush=true` (apps/device-service internal/transport, PushTag). This
// module subscribes to EdgeX's own internal message bus and hands exactly
// those events to the Device API's normal reading path
// (routes/devices.ts publishPushedReading), so a pushed value reaches the
// UI and orchestrator processes immediately instead of on the next poll.
//
// Every OTHER event on the bus is ignored on purpose: EdgeX also emits one
// for each ordinary core-command read/write, and those already went
// through the Device API's own read path - processing them here too would
// publish every polled reading twice.
//
// It also listens to core-metadata's system events for devices
// (PLAN_LIVENESS.md, 2026-12-20): a device's OperatingState - UP / DOWN, the
// EdgeX standard for "does it answer" - reaches the UI as it changes
// (routes/devices.ts publishOperatingState).

import mqtt from "mqtt";

import { config } from "./config.js";
import { setOperatingState } from "./deviceOperatingStates.js";
import { listEdgeXDevices, normalizeReading, type EdgeXReading } from "./edgex.js";
import { logger } from "./logger.js";
import { reassertAfterReturn } from "./manualReassert.js";
import { publishOperatingState, publishPushedReading } from "./routes/devices.js";

// Must match device-service's transport.PushTag.
const PUSH_TAG = "nexusPush";
// Every device event EdgeX publishes: edgex/events/device/<service>/<profile>/<device>/<source>.
const EVENTS_TOPIC = "edgex/events/device/#";
// core-metadata's device changes: edgex/system-events/core-metadata/device/<action>/<service>/<profile>.
const SYSTEM_TOPIC = "edgex/system-events/core-metadata/device/#";

interface SystemEnvelope {
  payload?: { type?: string; action?: string; details?: { name?: string; operatingState?: string } };
}

interface BusEnvelope {
  payload?: {
    event?: {
      deviceName?: string;
      tags?: Record<string, string>;
      readings?: EdgeXReading[];
    };
  };
}

/** Every device's OperatingState as core-metadata holds it now - then the system events keep it current. */
async function loadOperatingStates(): Promise<void> {
  try {
    for (const d of await listEdgeXDevices()) setOperatingState(d.name, d.operatingState);
    logger.info("device operating states loaded");
  } catch (err) {
    logger.warn({ err }, "device operating states: core-metadata not reachable - retrying");
    setTimeout(() => void loadOperatingStates(), config.edgex.messageBus.statesRetryMs);
  }
}

export function startEdgexPushBridge(): void {
  void loadOperatingStates();
  const { host, port } = config.edgex.messageBus;
  if (!host) {
    logger.warn("EDGEX_MESSAGEBUS_HOST not set - device pushes will not be bridged (polling still works)");
    return;
  }

  // Auto-reconnects on its own (mqtt.js default), so neither an EdgeX bus
  // restart nor this API starting before the broker needs a restart here.
  const client = mqtt.connect({ host, port, clientId: config.edgex.messageBus.clientId, clean: true });
  client.on("connect", () => {
    logger.info({ host, port }, "EdgeX push bridge connected");
    client.subscribe([EVENTS_TOPIC, SYSTEM_TOPIC], { qos: 0 }, (err) => {
      if (err) logger.error({ err }, "EdgeX push bridge: subscribe failed");
    });
  });
  client.on("error", (err) => logger.warn({ err }, "EdgeX push bridge: connection error"));
  client.on("message", (topic, payload) => {
    const handle = topic.startsWith("edgex/system-events/") ? handleSystemEvent : handleMessage;
    void handle(payload).catch((err) => logger.warn({ err, topic }, "EdgeX push bridge: failed to handle event"));
  });
}

async function handleMessage(payload: Buffer): Promise<void> {
  const event = (JSON.parse(payload.toString("utf8")) as BusEnvelope).payload?.event;
  if (event?.tags?.[PUSH_TAG] !== "true" || !event.deviceName) return;
  const reading = event.readings?.[0];
  if (!reading) return;

  const normalized = normalizeReading(reading);
  // EdgeX origin is nanoseconds since epoch - ms for everything on this side.
  const originMs = Math.floor(normalized.origin / 1e6);
  const delivered = await publishPushedReading(event.deviceName, originMs, normalized.value);
  if (delivered === 0) {
    logger.debug({ edgexDevice: event.deviceName }, "EdgeX push bridge: no active Device for this EdgeX device");
  }
}

async function handleSystemEvent(payload: Buffer): Promise<void> {
  const event = (JSON.parse(payload.toString("utf8")) as SystemEnvelope).payload;
  if (event?.type !== "device" || event.action === "delete") return;
  const { name, operatingState } = event.details ?? {};
  if (!name || !operatingState) return;
  const targets = await publishOperatingState(name, operatingState);
  // back after a restart or a lost connection - what a person set by hand is written to it again
  if (targets > 0 && operatingState === "UP") await reassertAfterReturn(name);
}
