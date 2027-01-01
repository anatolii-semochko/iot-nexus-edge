import type { FastifyInstance, RequestPayload } from "fastify";
import { createGunzip, type Gunzip } from "node:zlib";

import { can } from "../access/principal.js";
import { scopeFilter } from "../access/scope.js";
import { logCommand } from "../commandLog.js";
import { config } from "../config.js";
import { configProblems } from "../configSchemas.js";
import { pool } from "../db.js";
import { instanceUnits } from "../dnpInstances.js";
import { localObjects } from "../link/objects.js";
import { newLinkToken, remoteSystems, systemOfToken, takeReport } from "../link/remote.js";
import { reportProblem, withWaiting } from "../link/rules.js";
import { controls, incidents, takeIncidents } from "../notify/store.js";
import type { LinkChange, LinkObject, LinkReport } from "../link/types.js";

// A park of objects of one kind - this system's and the remote ones' in one list (iot AGENTS_TO_DO.md 2026-12-31) - and
// the link's own door for the remote systems (docs/LINK.md). An object is addressed by its process: a local one's own, a
// remote one's system's process and its key there. A write to a remote process waits in the queue (remote_changes) for
// its system to call.

const DEFAULT_OFFLINE_MIN = 10;
// a change done or refused stays beside the object this long
const SHOWN_CHANGES_H = 24;
const HISTORY = 100;

interface ChangeRow {
  id: number;
  process_id: number;
  remote_process: number;
  operation: LinkChange["operation"];
  payload: LinkChange["payload"];
  status: "waiting" | "sent" | "applied" | "refused";
  error: string | null;
  by: string | null;
  created_at: Date;
  done_at: Date | null;
}
interface TaskRow {
  process_id: number;
  object_key: string;
  task_id: string;
  taken_by: number | null;
  taken_name: string | null;
  taken_at: Date;
}

// a packed body as Fastify takes it: it compares the received length with Content-Length
function unpacked(payload: RequestPayload): RequestPayload {
  const out: RequestPayload = Object.assign(createGunzip(), { receivedEncodedLength: 0 });
  payload.on("data", (chunk: Buffer) => (out.receivedEncodedLength! += chunk.length));
  payload.on("error", (err) => (out as Gunzip).destroy(err));
  payload.pipe(out as Gunzip);
  return out;
}

export async function fleetRoutes(app: FastifyInstance): Promise<void> {
  // the remote systems' door: their own key, not a session; checked before the body is read
  app.post<{ Body: LinkReport }>(
    "/link/v1/report",
    {
      bodyLimit: config.link.maxReportBytes,
      onRequest: async (request, reply) => {
        const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
        if (!token || (await systemOfToken(token)) === null) return reply.code(401).send({ error: "unknown key" });
      },
      // a slow channel sends it packed; the limit holds for the unpacked body
      preParsing: async (request, _reply, payload) => (request.headers["content-encoding"] === "gzip" ? unpacked(payload) : payload),
    },
    async (request, reply) => {
      const processId = await systemOfToken(request.headers.authorization!.slice("Bearer ".length));
      if (processId === null) return reply.code(401).send({ error: "unknown key" });
      const problem = reportProblem(request.body);
      if (problem) return reply.code(400).send({ error: problem });
      return { changes: await takeReport(processId, request.body) };
    },
  );

  app.get<{ Params: { kind: string } }>("/fleet/:kind", async (request) => {
    const { kind } = request.params;
    const scope = await scopeFilter(request, "processes.view");
    const seen = (id: number) => !scope || scope.process(id);
    const [local, remote, systems, changes, tasks, units, problems] = await Promise.all([
      localObjects(kind),
      remoteSystems(),
      pool.query<{ id: number; name: string; config: { place?: string; offlineAfterMin?: number; url?: string } }>("SELECT id, name, config FROM processes WHERE kind = 'remote-system' ORDER BY id"),
      pool.query<ChangeRow>(
        `SELECT c.*, COALESCE(u.display_name, u.username) AS by FROM remote_changes c LEFT JOIN users u ON u.id = c.created_by
         WHERE c.status IN ('waiting', 'sent') OR (c.status IN ('applied', 'refused') AND c.done_at > now() - make_interval(hours => ${SHOWN_CHANGES_H})) ORDER BY c.id`,
      ),
      pool.query<TaskRow>(
        `SELECT t.process_id, t.object_key, t.task_id, t.taken_by, t.taken_at, COALESCE(u.display_name, u.username) AS taken_name
         FROM object_tasks t LEFT JOIN users u ON u.id = t.taken_by WHERE t.done_at IS NULL`,
      ),
      instanceUnits(),
      incidents(),
    ]);
    const names = new Map((await pool.query<{ id: number; name: string }>("SELECT id, COALESCE(display_name, username) AS name FROM users")).rows.map((u) => [u.id, u.name]));
    const now = Date.now();
    const full = (processId: number, key: string, o: LinkObject, extra: Record<string, unknown>) => ({
      ...o,
      ref: key ? `${processId}/${key}` : String(processId),
      processId,
      objectKey: key,
      ...extra,
      can: {
        control: can(request.principal!, "processes.control", units.processUnit.get(processId) ?? null),
        config: can(request.principal!, "processes.config", units.processUnit.get(processId) ?? null),
      },
      // who is on a problem - the same mark as on the Notifications page; a remote one's message is its system's process's
      issues: o.issues.map((i) => {
        const p = problems.find((x) => x.type === i.type && (key ? x.process_id === processId && x.code === `${key}:${i.code}`.slice(0, 120) : x.process_id === i.processId && x.code === i.code));
        return { ...i, problemId: p?.id ?? null, taken: p?.taken_by ? { by: names.get(p.taken_by) ?? null, userId: p.taken_by, at: p.taken_at } : null };
      }),
      tasks: o.tasks.map((t) => {
        const open = tasks.rows.find((x) => x.process_id === processId && x.object_key === key && x.task_id === t.id);
        return { ...t, taken: open ? { by: open.taken_name, userId: open.taken_by, at: open.taken_at } : null };
      }),
    });
    const objects = local.filter((o) => seen(o.processId)).map((o) => full(o.processId, "", o, { remote: false, online: true, seenAt: null, url: null, system: null, changes: [] }));
    const waiting: { processId: number; name: string; place: string | null }[] = [];
    for (const s of systems.rows.filter((x) => seen(x.id))) {
      const r = remote.get(s.id);
      if (!r?.received_at || !r.report) {
        waiting.push({ processId: s.id, name: s.name, place: s.config.place ?? null });
        continue;
      }
      const online = now - r.received_at.getTime() < (s.config.offlineAfterMin ?? DEFAULT_OFFLINE_MIN) * 60_000;
      for (const o of r.report.objects.filter((x) => x.kind === kind)) {
        const own = changes.rows.filter((c) => c.process_id === s.id && o.data?.processes.some((p) => p.id === c.remote_process));
        objects.push(
          full(s.id, o.key, { ...o, place: s.config.place || o.place, data: withWaiting(o.data, own) }, {
            remote: true,
            online,
            seenAt: r.received_at,
            url: s.config.url || null,
            system: s.name,
            changes: own.map((c) => ({ id: c.id, operation: c.operation, payload: c.payload, status: c.status, error: c.error, by: c.by, createdAt: c.created_at, doneAt: c.done_at })),
          }),
        );
      }
    }
    return { objects, waiting };
  });

  // --- a remote system's processes: the same two writes as a local process has (routes/processes.ts)
  const remoteProcess = async (systemId: number, remoteId: number) =>
    (await remoteSystems()).get(systemId)?.report?.objects.flatMap((o) => o.data?.processes ?? []).find((p) => p.id === remoteId);
  const queue = async (systemId: number, remoteId: number, operation: LinkChange["operation"], payload: LinkChange["payload"], userId: number) => {
    await logCommand({ processId: systemId, action: operation, value: { remoteProcess: remoteId, ...(payload.sections ?? payload) }, source: "api", actorUserId: userId });
    await pool.query("INSERT INTO remote_changes (process_id, remote_process, operation, payload, created_by) VALUES ($1, $2, $3, $4, $5)", [systemId, remoteId, operation, JSON.stringify(payload), userId]);
    return { status: "waiting" };
  };

  app.patch<{ Params: { processId: string; remoteId: string }; Body: Record<string, unknown> & { $seen?: Record<string, string | null> } }>(
    "/fleet/systems/:processId/processes/:remoteId/config",
    { config: { permission: "processes.config" } },
    async (request, reply) => {
      const [systemId, remoteId] = [Number(request.params.processId), Number(request.params.remoteId)];
      const { $seen: seen, ...sections } = request.body ?? {};
      const p = await remoteProcess(systemId, remoteId);
      if (!p) return reply.code(404).send({ error: "no such process there" });
      if (Object.keys(sections).length === 0) return reply.code(400).send({ error: "nothing to change" });
      // the kind known here - checked at once, not after a day without a connection (there it is checked again)
      const problems = configProblems(p.kind, sections);
      if (problems.length > 0) return reply.code(400).send({ error: `invalid config: ${problems.join("; ")}`, problems });
      return queue(systemId, remoteId, "config", { sections, seen }, request.user.sub);
    },
  );
  app.post<{ Params: { processId: string; remoteId: string }; Body: { action?: string; params?: Record<string, unknown> } }>(
    "/fleet/systems/:processId/processes/:remoteId/commands",
    { config: { permission: "processes.control" } },
    async (request, reply) => {
      const [systemId, remoteId] = [Number(request.params.processId), Number(request.params.remoteId)];
      const { action, params = {} } = request.body ?? {};
      if (!action) return reply.code(400).send({ error: "action is required" });
      if (!(await remoteProcess(systemId, remoteId))) return reply.code(404).send({ error: "no such process there" });
      return queue(systemId, remoteId, "command", { action, params }, request.user.sub);
    },
  );
  // a change still waiting is taken back (a sent one may be made already)
  app.delete<{ Params: { processId: string; changeId: string } }>("/fleet/systems/:processId/changes/:changeId", { config: { permission: "processes.config" } }, async (request, reply) => {
    const done = await pool.query("UPDATE remote_changes SET status = 'cancelled', done_at = now() WHERE id = $2 AND process_id = $1 AND status = 'waiting'", [
      Number(request.params.processId),
      Number(request.params.changeId),
    ]);
    return done.rowCount ? { ok: true } : reply.code(409).send({ error: "the change is already on its way" });
  });

  // --- the works: take one / give it back; what was done
  app.post<{ Params: { processId: string }; Body: { objectKey?: string; taskId: string; take: boolean; title?: { text: string }; days?: number | null; problems?: number[] } }>(
    "/fleet/objects/:processId/tasks",
    { config: { permission: "processes.control" } },
    async (request, reply) => {
      const processId = Number(request.params.processId);
      const { objectKey = "", taskId, take, title, days = null, problems = [] } = request.body ?? {};
      if (!taskId || typeof taskId !== "string") return reply.code(400).send({ error: "taskId is required" });
      if (take)
        await pool.query(
          `INSERT INTO object_tasks (process_id, object_key, task_id, title, days, taken_by) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (process_id, object_key, task_id) WHERE done_at IS NULL DO UPDATE SET taken_by = $6, taken_at = now()`,
          [processId, objectKey, taskId, JSON.stringify({ ...(title ?? {}), text: String(title?.text ?? taskId).slice(0, 200) }), days, request.user.sub],
        );
      else await pool.query("DELETE FROM object_tasks WHERE process_id = $1 AND object_key = $2 AND task_id = $3 AND done_at IS NULL", [processId, objectKey, taskId]);
      // the problems the work is about go with it: whoever is told of them sees who is on it
      if (Array.isArray(problems) && problems.length > 0) {
        const units = await instanceUnits();
        const mine = (await incidents()).filter((i) => problems.includes(i.id) && controls(request.principal!, units, i.process_id));
        await takeIncidents(mine.map((i) => i.id), request.user.sub, take);
      }
      return { ok: true };
    },
  );
  app.get<{ Params: { processId: string }; Querystring: { objectKey?: string } }>("/fleet/objects/:processId/tasks", { config: { permission: "processes.view" } }, async (request) => {
    const { rows } = await pool.query(
      `SELECT t.id, t.title, t.taken_at AS "takenAt", t.done_at AS "doneAt", COALESCE(u.display_name, u.username) AS by FROM object_tasks t LEFT JOIN users u ON u.id = t.taken_by
       WHERE t.process_id = $1 AND t.object_key = $2 AND t.done_at IS NOT NULL ORDER BY t.done_at DESC LIMIT ${HISTORY}`,
      [Number(request.params.processId), request.query.objectKey ?? ""],
    );
    return { items: rows };
  });

  // --- a remote system: its key and last report (the process itself reads it too - devices/processes/remote-system)
  app.get<{ Params: { processId: string } }>("/fleet/systems/:processId", { config: { permission: "processes.view" } }, async (request) => {
    const processId = Number(request.params.processId);
    const { rows } = await pool.query<{ token_created_at: Date | null; received_at: Date | null; report: LinkReport | null }>(
      "SELECT token_created_at, received_at, report FROM remote_systems WHERE process_id = $1",
      [processId],
    );
    const open = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM remote_changes WHERE process_id = $1 AND status IN ('waiting', 'sent')", [processId]);
    const r = rows[0];
    return {
      keyCreatedAt: r?.token_created_at ?? null,
      receivedAt: r?.received_at ?? null,
      reportedName: r?.report?.system?.name ?? null,
      waitingChanges: open.rows[0].n,
      objects: (r?.report?.objects ?? []).map((o) => ({ key: o.key, name: o.name, state: o.state, issues: o.issues })),
    };
  });
  app.post<{ Params: { processId: string } }>("/fleet/systems/:processId/key", { config: { permission: "processes.config" } }, async (request, reply) => {
    const processId = Number(request.params.processId);
    const kind = (await pool.query<{ kind: string }>("SELECT kind FROM processes WHERE id = $1", [processId])).rows[0]?.kind;
    if (kind !== "remote-system") return reply.code(404).send({ error: "not a remote system" });
    await logCommand({ processId, action: "command", value: { action: "newLinkKey" }, source: "api", actorUserId: request.user.sub });
    return { token: await newLinkToken(processId) };
  });
}
