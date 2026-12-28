import { config } from "../config.js";
import { pool } from "../db.js";
import { aiAgentUserId } from "./agentAccess.js";
import { logger } from "../logger.js";
import { createProcess, giveProcessCommand, type NewProcess, ProcessWriteError, switchProcess, writeProcessConfig } from "../processWrites.js";
import { createDevice, createNode, type NewDevice, type NewNode, RegistryError } from "../registry.js";
import { can, type Principal, setUserRoles } from "../access/principal.js";
import { instanceUnits } from "../dnpInstances.js";
import { rolesProblem } from "../routes/access.js";
import { writeDayNote } from "../dayNotes.js";
import * as processRegistry from "../processRegistry.js";
import { readDeviceValues } from "../routes/devices.js";
import type { Instance, Level } from "./instances.js";
import { type BasisChange, type BasisInput, changesSince, defaultTolerance, type ProposalBasis } from "./proposalBasis.js";
import { dnpActionOf } from "./dnpActions.js";
import { checkAiLimits } from "./limitsStore.js";

// The AI Assistant's proposals (Rasbora AI Assistant, stage 6 - nexus-
// edge-aquarium AGENTS_TO_DO.md 2026-10-17; migration 071): every change an
// agent asks for goes through here, whatever its access level:
// - Auto - applied at once as the `ai-agent` user;
// - Confirm - pending until a person accepts it (applied as that person) or
//   rejects it (the messenger's card, Logs -> AI Proposals);
// - Off - the proposing tool isn't offered at all (tools.ts).
// Install - a DNP instance (a process), a node with its devices, a device
// (registry.ts, stage 8); a person's roles (B1.4, "roles" - "grants" before 2026-10-27) - a security
// change: never applied on its own (always pending, whatever the level),
// decided only by a person who manages users (routes/ai.ts).
// Applying is processWrites.ts - the same writes a person's edit makes
// (schema, stamps, command log, author), source "ai". A config proposal
// keeps the stamps its agent saw: a section someone changed since is
// refused on Accept (failed), never overwritten unseen.
// A pending proposal doesn't wait for ever and isn't applied blindly (2026-12-28, migration 116): after
// `expires_at` (a command - minutes, the rest - a day; config.ai) it is `expired`; on Accept the system reads
// again what it stood on (proposalBasis.ts) - something changed: the person sees what, and accepts it
// regardless or rejects it.
// A config change stays within the AI's own limits of its process (limits.ts, migration 117) - checked here for every
// agent and level, now and when it is applied (the limits may have been tightened since).

export type ProposalAccess = "config" | "control" | "install";
export type Operation = "config" | "command" | "switch" | "create-process" | "create-node" | "create-device" | "roles" | "day-note" | "dnp";
export type ProposalStatus = "pending" | "applied" | "rejected" | "failed" | "expired";

/** What applies, per operation (`payload`). */
export type Payload =
  | { sections: Record<string, unknown> } // config
  | { action: string; params: Record<string, unknown> } // command
  | { action: "ON" | "OFF" } // switch
  | NewProcess // create-process
  | NewNode // create-node (with the devices its node.yaml declares)
  | NewDevice // create-device
  | { userId: number; roles: string[] } // roles - a person's roles, replaced as a whole
  | { op: "add" | "update" | "delete"; noteId: number | null; fields: Record<string, unknown> } // day-note
  | { action: string; data: Record<string, unknown> }; // dnp - a package's own action (ai/dnpActions.ts)

export interface ProposalInput {
  access: ProposalAccess;
  operation: Operation;
  processId: number | null;
  summary: string;
  reason: string;
  payload: Payload;
  // what it replaces (the diff's left side); a config's - also `stamps` seen
  before: Record<string, unknown> | null;
  // the readings it stands on, as the agent named them
  basis?: BasisInput[];
}

/** Where a proposal comes from - the built-in assistant's conversation or an MCP client's token. */
export interface ProposalOrigin {
  instance: Instance;
  conversationId?: number | null;
  mcpTokenId?: number | null;
  // the agent's account: its roles must allow the change on the object (an MCP service account, or the
  // built-in assistant's `ai-agent` - migration 110); `actorUserId` - the author of what applies on Auto
  // (absent - `ai-agent`)
  principal?: Principal | null;
  actorUserId?: number | null;
}

// the permission an operation needs on its process (or anywhere, for a new one)
const OPERATION_PERMISSION: Record<string, string> = {
  config: "processes.config",
  command: "processes.control",
  switch: "processes.control",
  "day-note": "processes.control",
  dnp: "processes.control",
  "create-process": "processes.manage",
  "create-node": "nodes.manage",
  "create-device": "devices.manage",
};

/** Whether an account's roles allow an operation (on its process's object, when it has one). */
async function principalAllows(p: Principal, operation: string, processId: number | null): Promise<boolean> {
  const perm = OPERATION_PERMISSION[operation];
  if (!perm) return false; // roles and anything new: a person's
  if (processId === null) return can(p, perm);
  const unit = (await instanceUnits()).processUnit.get(processId);
  return can(p, perm, unit ?? undefined);
}

export interface Proposal {
  id: number;
  conversationId: number | null;
  viaMcp: boolean;
  instanceKey: string;
  access: ProposalAccess;
  operation: Operation;
  processId: number | null;
  processName: string | null;
  summary: string;
  reason: string;
  payload: Payload;
  before: Record<string, unknown> | null;
  status: ProposalStatus;
  result: unknown;
  error: string | null;
  basis: ProposalBasis | null;
  acceptedOver: BasisChange[] | null;
  createdAt: string;
  expiresAt: string | null;
  decidedBy: { id: number; name: string } | null;
  decidedAt: string | null;
}

const SELECT = `
  SELECT a.*, p.name AS process_name, COALESCE(u.display_name, u.username) AS decided_by_name
  FROM ai_proposals a
  LEFT JOIN processes p ON p.id = a.process_id
  LEFT JOIN users u ON u.id = a.decided_by`;

interface ProposalRow {
  id: number;
  conversation_id: number | null;
  via: "assistant" | "mcp";
  instance_key: string;
  access: ProposalAccess;
  operation: Operation;
  process_id: number | null;
  process_name: string | null;
  summary: string;
  reason: string;
  payload: Payload;
  before: Record<string, unknown> | null;
  status: ProposalStatus;
  result: unknown;
  error: string | null;
  basis: ProposalBasis | null;
  accepted_over: BasisChange[] | null;
  created_at: Date;
  expires_at: Date | null;
  decided_by: number | null;
  decided_by_name: string | null;
  decided_at: Date | null;
}

const toProposal = (r: ProposalRow): Proposal => ({
  id: r.id,
  conversationId: r.conversation_id,
  viaMcp: r.via === "mcp",
  instanceKey: r.instance_key,
  access: r.access,
  operation: r.operation,
  processId: r.process_id,
  processName: r.process_name,
  summary: r.summary,
  reason: r.reason,
  payload: r.payload,
  before: r.before,
  status: r.status,
  result: r.result,
  error: r.error,
  basis: r.basis,
  acceptedOver: r.accepted_over,
  createdAt: r.created_at.toISOString(),
  expiresAt: r.expires_at?.toISOString() ?? null,
  decidedBy: r.decided_by === null ? null : { id: r.decided_by, name: r.decided_by_name ?? "?" },
  decidedAt: r.decided_at?.toISOString() ?? null,
});


export async function getProposal(id: number): Promise<Proposal | null> {
  const row = (await pool.query<ProposalRow>(`${SELECT} WHERE a.id = $1`, [id])).rows[0];
  return row ? toProposal(row) : null;
}

export interface ProposalFilter {
  conversationId?: number;
  status?: ProposalStatus;
  // the conversations of this user only (a non-admin's view)
  ownerId?: number;
  limit?: number;
  offset?: number;
}

/** Proposals, newest first (a conversation's - in order), and how many match. */
export async function listProposals(filter: ProposalFilter): Promise<{ items: Proposal[]; total: number }> {
  const where: string[] = [];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    args.push(v);
    where.push(sql.replace("?", `$${args.length}`));
  };
  if (filter.conversationId !== undefined) add("a.conversation_id = ?", filter.conversationId);
  if (filter.status) add("a.status = ?", filter.status);
  if (filter.ownerId !== undefined) add("a.conversation_id IN (SELECT id FROM ai_conversations WHERE created_by = ?)", filter.ownerId);
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const order = filter.conversationId !== undefined ? "a.id" : "a.id DESC";
  const [rows, total] = await Promise.all([
    pool.query<ProposalRow>(`${SELECT} ${whereSql} ORDER BY ${order} LIMIT $${args.length + 1} OFFSET $${args.length + 2}`, [
      ...args,
      Math.min(Math.max(filter.limit ?? 50, 1), 500),
      Math.max(filter.offset ?? 0, 0),
    ]),
    pool.query<{ n: string }>(`SELECT count(*) AS n FROM ai_proposals a ${whereSql}`, args),
  ]);
  return { items: rows.rows.map(toProposal), total: Number(total.rows[0].n) };
}

/** Who started the conversation a proposal came from (null - an MCP client's, or the conversation is gone). */
export async function proposalOwner(id: number): Promise<number | null> {
  return (
    (await pool.query<{ created_by: number | null }>("SELECT c.created_by FROM ai_proposals a JOIN ai_conversations c ON c.id = a.conversation_id WHERE a.id = $1", [id]))
      .rows[0]?.created_by ?? null
  );
}

/** What the named readings and the process are now. A reading keeps its tolerance and name from `named`. */
async function readBasis(processId: number | null, named: { deviceId: number | null; metric: string | null; name: string; tolerance: number | null }[]): Promise<ProposalBasis> {
  const deviceIds = [...new Set(named.map((n) => n.deviceId).filter((id): id is number => id !== null))];
  const [state, values] = await Promise.all([
    processId === null ? null : processRegistry.getPublicState(processId),
    deviceIds.length ? readDeviceValues(deviceIds, config.deviceValuesMaxAgeMs, logger) : {},
  ]);
  const metrics = (state?.metrics ?? {}) as Record<string, unknown>;
  return {
    process: state && {
      status: state.status,
      alarms: state.messages.filter((m) => m.type !== "message").map((m) => ({ key: `${m.type}:${m.code}:${m.subject ?? ""}`, text: m.text })),
    },
    readings: named.map((n) => {
      // a device that is DOWN has no reading - a command's last value says nothing about it
      const read = n.deviceId !== null ? (values as Awaited<ReturnType<typeof readDeviceValues>>)[n.deviceId] : undefined;
      return { ...n, value: n.deviceId !== null ? (read && !read.down ? read.value : null) : (metrics[n.metric ?? ""] ?? null) };
    }),
  };
}

/** The basis of a new proposal: the agent's named readings, read by the system now. */
async function basisOf(processId: number | null, named: BasisInput[]): Promise<ProposalBasis> {
  const ids = named.map((n) => n.deviceId).filter((id): id is number => id !== undefined);
  const names = new Map(
    ids.length ? (await pool.query<{ id: number; name: string }>("SELECT id, name FROM devices WHERE id = ANY($1::int[])", [ids])).rows.map((r) => [r.id, r.name]) : [],
  );
  const basis = await readBasis(
    processId,
    named.map((n) => {
      if ((n.deviceId === undefined) === (n.metric === undefined)) throw new ProcessWriteError("basis: each reading needs deviceId or metric", 400);
      const name = n.deviceId !== undefined ? names.get(n.deviceId) : n.metric;
      if (!name) throw new ProcessWriteError(`basis: no device ${n.deviceId}`, 400);
      return { deviceId: n.deviceId ?? null, metric: n.metric ?? null, name, tolerance: n.tolerance ?? null };
    }),
  );
  for (const r of basis.readings) {
    if (r.value === null) throw new ProcessWriteError(`basis: "${r.name}" has no reading now`, 409);
    if (r.value !== null && typeof r.value === "object") throw new ProcessWriteError(`basis: "${r.name}" is not a single value`, 400);
    r.tolerance ??= defaultTolerance(r.value, config.ai.basisTolerancePercent);
  }
  return basis;
}

const COMMANDS: Operation[] = ["command", "switch"];
const expiresInMin = (operation: Operation) => (COMMANDS.includes(operation) ? config.ai.proposalCommandTtlMin : config.ai.proposalTtlMin);

/** The pending proposals past their time - expired (maintenance.ts, every minute; a decision checks its own). */
export async function expireProposals(): Promise<number> {
  return (await pool.query("UPDATE ai_proposals SET status = 'expired' WHERE status = 'pending' AND decided_at IS NULL AND expires_at <= now()")).rowCount ?? 0;
}

/**
 * An agent's proposal: stored; on Auto - applied at once as `ai-agent`. The
 * caller (the proposing tool) has checked it can apply now.
 */
export async function propose(input: ProposalInput, origin: ProposalOrigin): Promise<Proposal> {
  const level: Level = origin.instance.access[input.access];
  if (level === "off") throw new ProcessWriteError(`${origin.instance.name}: ${input.access} is off`, 403);
  // (a people's roles change - never applied by an agent: a person with users.manage decides it)
  if (origin.principal && input.operation !== "roles" && !(await principalAllows(origin.principal, input.operation, input.processId)))
    throw new ProcessWriteError(`${origin.instance.name}: its roles don't allow ${input.operation}${input.processId !== null ? ` on process ${input.processId}` : ""}`, 403);
  if (input.operation === "config" && input.processId !== null)
    await checkAiLimits(input.processId, (input.payload as { sections: Record<string, unknown> }).sections);
  const basis = await basisOf(input.processId, input.basis ?? []);
  const id = (
    await pool.query<{ id: number }>(
      `INSERT INTO ai_proposals (via, conversation_id, mcp_token_id, instance_key, access, operation, process_id, summary, reason, payload, before, basis, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now() + make_interval(mins => $13)) RETURNING id`,
      [
        origin.mcpTokenId ? "mcp" : "assistant",
        origin.conversationId ?? null,
        origin.mcpTokenId ?? null,
        origin.instance.key,
        input.access,
        input.operation,
        input.processId,
        input.summary,
        input.reason,
        JSON.stringify(input.payload),
        input.before === null ? null : JSON.stringify(input.before),
        JSON.stringify(basis),
        expiresInMin(input.operation),
      ],
    )
  ).rows[0].id;
  if (level === "auto" && input.operation !== "roles") return decide(id, origin.actorUserId ?? (await aiAgentUserId()), "accept", { fresh: true });
  return (await getProposal(id))!;
}

async function apply(p: ProposalRow, userId: number): Promise<unknown> {
  const processId = p.process_id;
  const needProcess = () => {
    if (processId === null) throw new ProcessWriteError("the process is gone", 410);
    return processId;
  };
  switch (p.operation) {
    case "config": {
      const { sections } = p.payload as { sections: Record<string, unknown> };
      await checkAiLimits(needProcess(), sections);
      const seen = (p.before?.stamps ?? {}) as Record<string, string | null>;
      const { stamps } = await writeProcessConfig(needProcess(), sections, seen, userId, "ai");
      return { stamps };
    }
    case "command": {
      const { action, params } = p.payload as { action: string; params: Record<string, unknown> };
      return { commandId: await giveProcessCommand(needProcess(), action, params, userId, "ai") };
    }
    case "switch":
      await switchProcess(needProcess(), (p.payload as { action: string }).action, userId, "ai");
      return { status: (p.payload as { action: string }).action };
    case "create-process": {
      const id = await createProcess(p.payload as NewProcess, userId, "ai");
      await pool.query("UPDATE ai_proposals SET process_id = $2 WHERE id = $1", [p.id, id]);
      return { processId: id };
    }
    case "create-node":
      return createNode(p.payload as NewNode, userId, "ai");
    case "create-device":
      return { deviceId: await createDevice(p.payload as NewDevice, userId, "ai") };
    case "day-note": {
      // the AI's note - its source "ai" whoever accepted it
      const { op, noteId, fields } = p.payload as { op: "add" | "update" | "delete"; noteId: number | null; fields: Record<string, unknown> };
      const out = await writeDayNote(needProcess(), op, noteId, fields, "ai", userId);
      if (out.status !== 200) throw new ProcessWriteError(out.error ?? "the note is gone", out.status);
      return { noteId: out.id };
    }
    case "dnp": {
      const { action: name, data } = p.payload as { action: string; data: Record<string, unknown> };
      const action = dnpActionOf(name);
      if (!action) throw new ProcessWriteError(`the package's action ${name} is not loaded`, 410);
      const proc = (
        await pool.query<{ id: number; name: string; kind: string; node_id: number | null }>("SELECT id, name, kind, node_id FROM processes WHERE id = $1", [needProcess()])
      ).rows[0];
      if (!proc) throw new ProcessWriteError("the process is gone", 410);
      try {
        return await action.apply(data, { id: proc.id, name: proc.name, kind: proc.kind, nodeId: proc.node_id }, userId);
      } catch (err) {
        // the package's refusal reaches the person; the stack - the api log
        logger.warn({ err, proposal: p.id, action: name }, "a package's AI action failed");
        throw new ProcessWriteError((err as Error).message, 400);
      }
    }
    case "roles": {
      const { userId: target, roles } = p.payload as { userId: number; roles: string[] };
      const user = (await pool.query<{ username: string }>("SELECT username FROM users WHERE id = $1", [target])).rows[0];
      if (!user) throw new ProcessWriteError("the person is gone", 404);
      const problem = await rolesProblem(user.username, roles);
      if (problem) throw new ProcessWriteError(problem, 400);
      await setUserRoles(target, roles);
      return { roles };
    }
  }
}

async function expireOne(id: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    "UPDATE ai_proposals SET status = 'expired' WHERE id = $1 AND status = 'pending' AND decided_at IS NULL AND expires_at <= now()",
    [id],
  );
  return Boolean(rowCount);
}

/**
 * A person's (or, on Auto, ai-agent's) decision on a pending proposal - the
 * proposal after it. Taken once: a proposal already decided or expired - 409.
 * An Accept of one whose readings have changed - 409 with `changes`, still
 * pending; `regardless` - the person saw them and accepts it anyway (kept with
 * the proposal). `fresh` - applied the moment it is made: nothing to compare.
 */
export async function decide(
  id: number,
  userId: number,
  decision: "accept" | "reject",
  { regardless = false, fresh = false }: { regardless?: boolean; fresh?: boolean } = {},
): Promise<Proposal> {
  if (await expireOne(id)) throw new ProcessWriteError("the proposal has expired - ask for a new one", 409, { expired: true });
  if (decision === "accept" && !fresh) {
    const p = await getProposal(id);
    if (p?.status === "pending" && p.basis) {
      const changes = changesSince(p.basis, await readBasis(p.processId, p.basis.readings));
      if (changes.length && !regardless) throw new ProcessWriteError("the readings have changed since the proposal", 409, { changes });
      if (changes.length) await pool.query("UPDATE ai_proposals SET accepted_over = $2 WHERE id = $1 AND status = 'pending' AND decided_at IS NULL", [id, JSON.stringify(changes)]);
    }
  }
  // claimed atomically - two people pressing Accept at once apply it once
  const claimed = (
    await pool.query<ProposalRow>(
      "UPDATE ai_proposals SET decided_by = $2, decided_at = now() WHERE id = $1 AND status = 'pending' AND decided_at IS NULL RETURNING *",
      [id, userId],
    )
  ).rows[0];
  if (!claimed) {
    const existing = await getProposal(id);
    if (!existing) throw new ProcessWriteError("no such proposal", 404);
    throw new ProcessWriteError(`the proposal is already ${existing.status === "pending" ? "being applied" : existing.status}`, 409);
  }
  if (decision === "reject") {
    await pool.query("UPDATE ai_proposals SET status = 'rejected' WHERE id = $1", [id]);
  } else {
    try {
      const result = await apply(claimed, userId);
      await pool.query("UPDATE ai_proposals SET status = 'applied', result = $2 WHERE id = $1", [id, JSON.stringify(result ?? null)]);
    } catch (err) {
      const known = err instanceof ProcessWriteError || err instanceof RegistryError || (err as { code?: string }).code === "23505";
      if (!known) logger.error({ err, proposal: id }, "applying an AI proposal failed");
      const message = known ? ((err as { detail?: string }).detail ?? (err as Error).message) : "applying failed - see the api log";
      await pool.query("UPDATE ai_proposals SET status = 'failed', error = $2 WHERE id = $1", [id, message]);
    }
  }
  return (await getProposal(id))!;
}
