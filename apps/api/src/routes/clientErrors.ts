import type { FastifyInstance } from "fastify";
import { config } from "../config.js";

// The interface's own errors (2026-12-13: a phone's Chrome translated the demo by itself, React lost the nodes it
// had drawn and the whole page went blank - nothing reached the server). The UI's error boundary reports what broke
// here; the line is logged at the error level, so it lands in `api_errors` like the API's own (errorLog.ts) -
// Logs and the daily checks see it. Any signed-in session (a guest too); a few reports per session and window, each
// field clipped - a looping page can't flood the table.

const recent = new Map<string, number[]>();

const clip = (v: unknown, n: number): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined;

export async function clientErrorRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: Record<string, unknown> }>("/client-errors", async (request, reply) => {
    const who = request.guestSession ?? String(request.principal?.userId ?? request.ip);
    const now = Date.now();
    const times = (recent.get(who) ?? []).filter((t) => now - t < config.clientErrors.windowMs);
    if (times.length >= config.clientErrors.maxPerWindow) return reply.code(204).send();
    times.push(now);
    recent.set(who, times);
    if (recent.size > 5000) for (const [k, v] of recent) if (now - v[v.length - 1] >= config.clientErrors.windowMs) recent.delete(k);

    const body = request.body ?? {};
    const message = clip(body.message, 500) ?? "unknown error";
    request.log.error(
      {
        client: {
          stack: clip(body.stack, 4000),
          componentStack: clip(body.componentStack, 4000),
          url: clip(body.url, 400),
          userAgent: clip(body.userAgent, 400),
          language: clip(body.language, 35),
          translated: body.translated === true ? true : undefined,
        },
      },
      `UI: ${message}`,
    );
    return reply.code(204).send();
  });
}
