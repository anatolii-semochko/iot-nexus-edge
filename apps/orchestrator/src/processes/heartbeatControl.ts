// "heartbeat-control" process kind (AGENTS.md's Heartbeating Control
// section): the platform's own watchdog. Every tick, reads the whole
// fleet (the same `GET /processes` call index.ts's own tick() already
// makes, not a second one) and compares each monitored process's
// `heartbeatLastSeenAt` against its own configured warning/error
// skipped-tick thresholds, raising WEM entries under *this* process's own
// id - not the stale process's own id. That's deliberate, confirmed with
// the user: `process_messages` has no FK for devices/nodes at all, and a
// process whose own runner is genuinely broken can't reliably report its
// own staleness (detecting that is the entire point of an independent
// watchdog).
//
// Nodes are evaluated here too - since 2026-12-20 (PLAN_LIVENESS.md) from
// the state the API draws from the node's physical devices' EdgeX
// OperatingStates (`heartbeatStale`, `liveness`: every device DOWN - the
// node lost, some - degraded), set by the device-service with the
// protocols' own mechanisms (CANopen heartbeat consumer, MQTT Last Will,
// the SDK's AllowedFails). No ticks and no touched counter for a node:
// the timing lives at the device. Devices themselves are watched by that
// same OperatingState, not here.
//
// A `simulated` node (partial physical network, AGENTS_TO_DO.md,
// 2026-08-09/10) is skipped entirely, not just quietly stale - there is
// no real hardware link for it to be stale *from* while deliberately in
// bench-test/service mode (the user's own framing), so raising "hasn't
// sent a heartbeat" for one would be a permanent, un-actionable false
// alarm rather than a real fault signal. Found live: turning simulated
// on for a node whose Heartbeat device has no producer of its own kept
// tripping this exact alarm every few minutes.
//
// Deliberately not skipping this process's own id in the loop below - if
// its own runner only sometimes throws (rather than every tick), letting
// it evaluate itself like any other entry gives it a narrow chance of
// noticing its own accumulated staleness on a tick it does succeed. If it
// stops running entirely, nothing (including this) can catch that from
// inside the orchestrator - a true external watchdog would be needed for
// that case, out of scope here.

import { config } from "../config.js";
import { apiClient, type MessageInput, type NodeRecord, type ProcessRecord } from "../apiClient.js";
import { TICK_INTERVAL_MS } from "../tickInterval.js";
import { tickProcesses } from "../tickProcesses.js";
import { wem } from "../messageText.js";

// `null` - never seen a heartbeat yet (a fresh deploy, or a process kind
// with no runner) - deliberately not treated as "infinitely stale", same
// defensive stance as resourceMonitor.ts's own "no CPU sample yet" skip.
// Its first run (after the orchestrator's start, once the API answers): the silence is counted from it at
// the latest - a restart (a deploy) found every process and node "silent" for the minutes it was down,
// Heartbeating Control itself too, and raised warnings / errors that cleared a tick later (iot
// AGENTS_TO_DO.md 2026-11-07, the messages audit)
let watchingSince: number | null = null;
// this watcher's last full run, and how many missed ticks of its own restart the grace
let lastRunAt: number | null = null;
const WATCHER_GAP_TICKS = 3;
// at least this long - with a half-second tick three ticks are an ordinary slow run, not a gap
const WATCHER_GAP_MS = Math.max(3000, WATCHER_GAP_TICKS * TICK_INTERVAL_MS);

function skippedTicks(lastSeenAt: string | null): number | null {
  if (!lastSeenAt) return null;
  // the stack still starting - no one's silence judged yet (config.heartbeatStartupGraceMs)
  if (watchingSince !== null && Date.now() - watchingSince < config.heartbeatStartupGraceMs) return null;
  const elapsedMs = Date.now() - Math.max(new Date(lastSeenAt).getTime(), watchingSince ?? Date.now());
  return Math.floor(elapsedMs / TICK_INTERVAL_MS);
}

// Shared by both the process and node loops below - same entity shape as
// far as staleness evaluation cares (heartbeat_control config + live
// heartbeatStopped/heartbeatLastSeenAt), just sourced from two different
// list endpoints. `kind` only affects the WEM message code/text prefix,
// so a process and a node with the same numeric id never collide on one
// `stale_*` code.
interface HeartbeatEntity {
  id: number;
  name: string;
  heartbeat_control: ProcessRecord["heartbeat_control"];
  heartbeatStopped: boolean;
  heartbeatLastSeenAt: string | null;
  // Only ever set on a NodeRecord - undefined for a process, which has
  // no such concept. See this file's own header comment.
  simulated?: boolean;
}

function evaluate(
  kind: "process" | "node",
  entities: HeartbeatEntity[],
  errorEntries: MessageInput[],
  warningEntries: MessageInput[],
): void {
  const label = kind === "process" ? "Process" : "Node";
  for (const monitored of entities) {
    if (monitored.simulated) continue;
    const { stoppable, warning, error } = monitored.heartbeat_control;
    if (stoppable && monitored.heartbeatStopped) continue;
    if (!warning && !error) continue;

    const ticks = skippedTicks(monitored.heartbeatLastSeenAt);
    if (ticks === null) continue;

    // Error takes precedence over warning, same mutual-exclusivity
    // convention as resourceMonitor.ts's own critical/warning split - an
    // entity is never reported as both at once.
    if (error && ticks >= error.numberSkippedTicks) {
      errorEntries.push({
        code: `stale_${kind}_${monitored.id}`,
        level: error.level,
        ...wem("{{label}} '{{name}}' hasn't sent a heartbeat in {{ticks}} ticks", { label, name: monitored.name, ticks }),
      });
    } else if (warning && ticks >= warning.numberSkippedTicks) {
      warningEntries.push({
        code: `stale_${kind}_${monitored.id}`,
        level: warning.level,
        ...wem("{{label}} '{{name}}' hasn't sent a heartbeat in {{ticks}} ticks", { label, name: monitored.name, ticks }),
      });
    }
  }
}

// Live push for Nodes (AGENTS.md section 61, AGENTS_TO_DO.md 2026-08-16) -
// replaces NodesList.jsx's old 10s poll. `heartbeatStale` is the request-
// time result `GET /nodes` already computes (apps/api/src/heartbeatControl.
// ts's nodeHeartbeatStaleness) - nothing "happens" the instant a node
// crosses its threshold, so this is the one place that can notice a
// passive transition: diff this tick's value against the last tick's, per
// node id, in-memory only (resets cleanly on restart - a fresh `undefined`
// here just means "skip the notify this one tick", same defensive stance
// as controlNode.ts's own `lastHeartbeat` map). Discrete node writes
// (simulated/group/name) publish their own live event directly from
// routes/nodes.ts - this only covers the passive case those can't.
const lastNodeStaleness = new Map<number, NodeRecord["heartbeatStale"]>();

async function notifyStalenessChanges(nodes: NodeRecord[]): Promise<void> {
  const changedIds: number[] = [];
  for (const node of nodes) {
    const previous = lastNodeStaleness.get(node.id);
    lastNodeStaleness.set(node.id, node.heartbeatStale);
    if (previous !== undefined && previous !== node.heartbeatStale) {
      changedIds.push(node.id);
    }
  }
  if (changedIds.length > 0) {
    await apiClient.broadcastNodeState(changedIds, "heartbeat-stale-changed");
  }
}

// A node's alarm - from the state the API drew (heartbeatStale / liveness); the levels its heartbeat_control gives.
function evaluateNodes(nodes: NodeRecord[], errorEntries: MessageInput[], warningEntries: MessageInput[]): void {
  for (const node of nodes) {
    const { warning, error } = node.heartbeat_control;
    const down = node.liveness?.down ?? 0;
    const total = node.liveness?.total ?? 0;
    const text = wem("Node '{{name}}' does not answer: {{down}} of {{total}} devices down", { name: node.name, down, total });
    if (node.heartbeatStale === "error" && error) {
      errorEntries.push({ code: `stale_node_${node.id}`, level: error.level, ...text });
    } else if (node.heartbeatStale !== "ok" && warning) {
      warningEntries.push({ code: `stale_node_${node.id}`, level: warning.level, ...text });
    }
  }
}

export async function runHeartbeatControl(process: ProcessRecord): Promise<void> {
  let processes: ProcessRecord[];
  let nodes: NodeRecord[];
  try {
    // the processes - this tick's list (tickProcesses.ts)
    processes = tickProcesses();
    nodes = await apiClient.listNodes();
  } catch {
    // Already logged once by index.ts's own tick() for this same failure -
    // nothing further to do this tick.
    return;
  }

  // the watcher itself silent a while (the API unreachable - a deploy restarting it): no one's heartbeat
  // could get through either - the grace starts again (no "silent" process for the API's own gap)
  const now = Date.now();
  if (watchingSince === null || (lastRunAt !== null && now - lastRunAt > WATCHER_GAP_MS)) watchingSince = now;
  lastRunAt = now;
  const errorEntries: MessageInput[] = [];
  const warningEntries: MessageInput[] = [];

  evaluate("process", processes, errorEntries, warningEntries);
  evaluateNodes(nodes, errorEntries, warningEntries);
  await notifyStalenessChanges(nodes);

  // Same row-highlight convention as resourceMonitor.ts - the boolean
  // flags drive the table row's red/yellow background, independent of
  // (but alongside) the WEM entries above which drive the notification
  // list/Dashboard.
  await apiClient.setCritical(process.id, errorEntries.length > 0);
  await apiClient.setWarning(process.id, errorEntries.length === 0 && warningEntries.length > 0);

  await apiClient.syncMessages(process.id, "error", errorEntries);
  await apiClient.syncMessages(process.id, "warning", warningEntries);
}
