import { pool } from "../db.js";
import { getPublicMany } from "../processRegistry.js";
import type { LinkData, LinkIssue, LinkKind, LinkObject } from "./types.js";

// This system's own objects of the kinds the packages registered - for a park's panel (routes/fleet.ts) and for the link
// to another system (sender.ts).

const CACHE_MS = 2000; // several viewers, one reading
const kinds = new Map<string, LinkKind>();

export function registerLinkKind(kind: LinkKind): void {
  kinds.set(kind.kind, kind);
}

export const linkKinds = () => [...kinds.keys()];

async function readSystem(): Promise<LinkData> {
  const [nodes, processes] = await Promise.all([
    pool.query<LinkData["nodes"][number]>("SELECT id, type, name, parent_id, location FROM nodes"),
    pool.query<Omit<LinkData["processes"][number], "metrics">>("SELECT id, name, kind, node_id, config, config_stamps FROM processes"),
  ]);
  const live = await getPublicMany(processes.rows.map((p) => p.id));
  return { nodes: nodes.rows, processes: processes.rows.map((p) => ({ ...p, metrics: live.get(p.id)?.metrics ?? {} })) };
}

async function openIssues(): Promise<Map<number, LinkIssue[]>> {
  const { rows } = await pool.query<{ process_id: number; type: "warning" | "error"; code: string; text: string; i18n: LinkIssue["i18n"]; created_at: Date }>(
    `SELECT process_id, type, code, text, i18n, created_at FROM log_messages
     WHERE resolved_at IS NULL AND type IN ('warning', 'error') ORDER BY type, created_at`,
  );
  const out = new Map<number, LinkIssue[]>();
  for (const r of rows) out.set(r.process_id, [...(out.get(r.process_id) ?? []), { type: r.type, code: r.code, text: r.text, i18n: r.i18n, since: r.created_at.toISOString(), processId: r.process_id }]);
  return out;
}

const cache = new Map<string, { at: number; objects: Promise<(LinkObject & { processId: number })[]> }>();

async function read(kind: LinkKind): Promise<(LinkObject & { processId: number })[]> {
  const [system, issues] = await Promise.all([readSystem(), openIssues()]);
  const out: (LinkObject & { processId: number })[] = [];
  for (const p of system.processes.filter((x) => x.kind === kind.processKind).sort((a, b) => a.id - b.id)) {
    const d = await kind.describe(p, system);
    if (!d) continue;
    const { processIds, ...rest } = d;
    // the errors first
    const own = processIds.flatMap((id) => issues.get(id) ?? []).sort((a, b) => a.type.localeCompare(b.type));
    out.push({
      ...rest,
      processId: p.id,
      key: `process:${p.id}`,
      kind: kind.kind,
      place: system.nodes.find((n) => n.id === p.node_id)?.location ?? null,
      issues: own,
      data: { nodes: system.nodes.filter((n) => n.id === p.node_id || system.processes.some((x) => processIds.includes(x.id) && x.node_id === n.id)), processes: system.processes.filter((x) => processIds.includes(x.id)) },
      state: own.some((i) => i.type === "error") ? "error" : own.length > 0 ? "warning" : "ok",
    });
  }
  return out;
}

/** The objects of a kind, as they are now. */
export function localObjects(kindKey: string): Promise<(LinkObject & { processId: number })[]> {
  const kind = kinds.get(kindKey);
  if (!kind) return Promise.resolve([]);
  const hit = cache.get(kindKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.objects;
  const objects = read(kind);
  cache.set(kindKey, { at: Date.now(), objects });
  objects.catch(() => cache.delete(kindKey));
  return objects;
}
