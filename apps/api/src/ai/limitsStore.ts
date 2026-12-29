import { logCommand } from "../commandLog.js";
import { configSchemaOf } from "../configSchemas.js";
import { pool } from "../db.js";
import { ProcessWriteError } from "../processWrites.js";
import { type AiLimits, limitFields, limitsBroken, limitsProblem, type LimitField, type SchemaNode } from "./limits.js";

// The AI's limits (limits.ts) of a process: read, saved by an admin (Service -> Config -> AI), checked for a proposal.

interface Row {
  id: number;
  name: string;
  kind: string;
  config: Record<string, unknown>;
  ai_limits: AiLimits;
}
async function row(processId: number): Promise<Row> {
  const p = (await pool.query<Row>("SELECT id, name, kind, config, ai_limits FROM processes WHERE id = $1", [processId])).rows[0];
  if (!p) throw new ProcessWriteError("no such process", 404);
  return p;
}
const schemaOf = (kind: string) => configSchemaOf(kind) as SchemaNode | null;

export interface ProcessLimits {
  processId: number;
  name: string;
  fields: LimitField[];
  config: Record<string, unknown>;
  limits: AiLimits;
}
export async function processLimits(processId: number): Promise<ProcessLimits> {
  const p = await row(processId);
  return { processId: p.id, name: p.name, fields: limitFields(schemaOf(p.kind)), config: p.config, limits: p.ai_limits };
}

export async function saveProcessLimits(processId: number, limits: unknown, userId: number): Promise<ProcessLimits> {
  const p = await row(processId);
  const problem = limitsProblem(limits, limitFields(schemaOf(p.kind)));
  if (problem) throw new ProcessWriteError(problem, 400);
  await logCommand({ processId, action: "config", value: { aiLimits: limits }, source: "ui", actorUserId: userId });
  await pool.query("UPDATE processes SET ai_limits = $2 WHERE id = $1", [processId, JSON.stringify(limits)]);
  return processLimits(processId);
}

/**
 * The processes whose config an instance's assistant may change, with how many fields are limited: the whole
 * system's - all, a package instance's - its group (its node's and that node's children's, as tools.ts scopeOf).
 */
export async function limitedProcesses(instanceProcessId: number | null): Promise<{ id: number; name: string; count: number }[]> {
  const rows = (
    await pool.query<{ id: number; name: string; kind: string; ai_limits: AiLimits }>(
      `SELECT p.id, p.name, p.kind, p.ai_limits FROM processes p
        WHERE $1::int IS NULL OR p.id = $1 OR p.node_id IN (
          SELECT n.id FROM nodes n, processes me WHERE me.id = $1 AND (n.id = me.node_id OR n.parent_id = me.node_id))
        ORDER BY p.id = $1 DESC, p.name`,
      [instanceProcessId],
    )
  ).rows;
  return rows.filter((p) => limitFields(schemaOf(p.kind)).length).map((p) => ({ id: p.id, name: p.name, count: Object.keys(p.ai_limits).length }));
}

/** Refuses an AI's change of a process's config that breaks its limits. */
export async function checkAiLimits(processId: number, sections: Record<string, unknown>): Promise<void> {
  const p = await row(processId);
  const problems = limitsBroken(p.ai_limits, schemaOf(p.kind), p.config, sections);
  if (problems.length) throw new ProcessWriteError(`outside the limits set for the AI: ${problems.join("; ")}`, 403, { limits: problems });
}
