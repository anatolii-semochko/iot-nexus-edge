import { nodeLivenessOf } from "../deviceOperatingStates.js";

// The answer of the tool system.overview for the whole system (ai/tools.ts). Pure - no I/O.

const ATTENTION_MAX = 20;

interface OverviewProcess {
  id: number;
  name: string;
  kind: string;
  node_id: number | null;
  state: { status: string; critical: boolean; warning: boolean; messages: { type: string; subject: string | null; text: string; created_at: unknown }[] };
}

export interface OverviewNode {
  id: number;
  name: string;
  type: string;
  parent_id: number | null;
  simulated: boolean;
  // its physical devices in EdgeX - their liveness (deviceOperatingStates.ts)
  edgex: string[] | null;
}

/**
 * The whole system in one answer that fits `toolMaxChars` on a site of hundreds of nodes: the processes first (a long
 * list of nodes cut them off, and the model took node ids for process ids), the nodes - counted.
 */
export function wholeOverview(processes: OverviewProcess[], nodes: OverviewNode[], nodeType?: string) {
  const attention = processes.flatMap((p) => p.state.messages.filter((m) => m.type !== "message").map((m) => ({ processId: p.id, process: p.name, type: m.type, subject: m.subject, text: m.text, since: m.created_at })));
  const byType: Record<string, number> = {};
  for (const n of nodes) byType[n.type] = (byType[n.type] ?? 0) + 1;
  const silent = nodes.map((n) => ({ n, live: nodeLivenessOf(n.edgex ?? []) })).filter((x) => x.live.level !== "ok");
  return {
    processes: processes.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      status: p.state.status,
      ...(p.state.critical ? { critical: true } : p.state.warning ? { warning: true } : {}),
      ...(p.state.messages.some((m) => m.type !== "message") ? { activeWem: p.state.messages.filter((m) => m.type !== "message").length } : {}),
    })),
    attention: attention.slice(0, ATTENTION_MAX),
    ...(attention.length > ATTENTION_MAX ? { attentionMore: attention.length - ATTENTION_MAX } : {}),
    nodes: { total: nodes.length, simulated: nodes.filter((n) => n.simulated).length, byType },
    // physical nodes that stopped answering, wholly or in part
    ...(silent.length ? { nodesNotAnswering: silent.slice(0, ATTENTION_MAX).map(({ n, live }) => `${n.id} ${n.name}: ${live.down} of ${live.total} devices silent`) } : {}),
    ...(nodeType ? { nodesOfType: nodes.filter((n) => n.type === nodeType).map((n) => ({ id: n.id, name: n.name, parentId: n.parent_id, simulated: n.simulated })) } : {}),
  };
}
