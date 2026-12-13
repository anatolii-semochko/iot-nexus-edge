import type { FastifyInstance } from "fastify";

import { pool } from "../db.js";

// The guests' visits (2026-12-01, migration 113): the UI reports each page a guest opens (with the browser's facts
// once, at the start); the administrator reads the visits - Logs -> Visits (users.manage). Nothing is recorded for
// a signed-in person.

// a visit's page count kept at most (a looping tab cannot grow it without end)
const MAX_PAGES = 2000;
const clip = (v: unknown, n: number): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined;

/** The browser's facts as sent - only the known keys, each clipped. */
function clientOf(raw: unknown): Record<string, unknown> {
  const c =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const [k, n] of [
    ["userAgent", 400],
    ["language", 35],
    ["timeZone", 64],
    ["referrer", 400],
    ["entry", 400],
    ["screen", 20],
  ] as const) {
    const v = clip(c[k], n);
    if (v) out[k] = v;
  }
  if (Array.isArray(c.languages))
    out.languages = c.languages
      .filter((x) => typeof x === "string")
      .slice(0, 8)
      .map((x) => String(x).slice(0, 35));
  return out;
}

export async function visitRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: { path?: string; client?: unknown } }>(
    "/visits/page",
    async (request, reply) => {
      const sid = request.guestSession;
      const path = clip(request.body?.path, 300);
      if (!sid || !path) return reply.code(204).send();
      const client = request.body?.client
        ? clientOf(request.body.client)
        : null;
      const { rows } = await pool.query<{ pages: number }>(
        `INSERT INTO guest_visits (session_id, client) VALUES ($1, COALESCE($2::jsonb, '{}'::jsonb))
       ON CONFLICT (session_id) DO UPDATE SET last_at = now(),
         client = CASE WHEN guest_visits.client = '{}'::jsonb AND $2::jsonb IS NOT NULL THEN $2::jsonb ELSE guest_visits.client END
       RETURNING pages`,
        [sid, client ? JSON.stringify(client) : null],
      );
      if ((rows[0]?.pages ?? 0) < MAX_PAGES) {
        await pool.query(
          "INSERT INTO guest_visit_pages (session_id, path) VALUES ($1, $2)",
          [sid, path],
        );
        await pool.query(
          "UPDATE guest_visits SET pages = pages + 1, last_at = now() WHERE session_id = $1",
          [sid],
        );
      }
      return reply.code(204).send();
    },
  );

  app.get<{ Querystring: { days?: string; limit?: string } }>(
    "/visits",
    async (request) => {
      const days = Math.min(
        365,
        Math.max(1, Number(request.query.days ?? 30) || 30),
      );
      const limit = Math.min(
        500,
        Math.max(1, Number(request.query.limit ?? 200) || 200),
      );
      const { rows } = await pool.query(
        `SELECT v.session_id AS id, v.started_at, v.last_at, v.pages, v.client,
         COALESCE((SELECT json_agg(json_build_object('at', p.at, 'path', p.path) ORDER BY p.at)
                   FROM guest_visit_pages p WHERE p.session_id = v.session_id), '[]') AS page_list,
         COALESCE((SELECT json_agg(json_build_object('id', c.id, 'title', c.title, 'at', c.created_at,
                     'messages', (SELECT count(*) FROM ai_messages m WHERE m.conversation_id = c.id)) ORDER BY c.created_at)
                   FROM ai_conversations c WHERE c.guest_session = v.session_id::text), '[]') AS conversations
       FROM guest_visits v
       WHERE v.started_at > now() - make_interval(days => $1)
       ORDER BY v.started_at DESC
       LIMIT $2`,
        [days, limit],
      );
      return rows;
    },
  );
}
