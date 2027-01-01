import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { scopeFilter } from "../access/scope.js";
import { secretsAvailable } from "../ai/secrets.js";
import { config } from "../config.js";
import { pool } from "../db.js";
import { instanceUnits } from "../dnpInstances.js";
import { type ChannelInput, channelRows, type ChannelRow, publicChannel, saveChannel, sendMessage, sendWebhook } from "../notify/channels.js";
import { addressOf, channelsOf } from "../notify/engine.js";
import { testMessage } from "../notify/message.js";
import { DEFAULT_PERSON, personProblem, type PersonSettings } from "../notify/rules.js";
import { contextOf, controls, incidents, type Person, people, places, saveSystemSettings, sees, type SystemSettings, systemSettings, takeIncidents } from "../notify/store.js";
import { linkCode } from "../notify/telegram.js";

// Notifications (docs/NOTIFICATIONS.md): the problems and who is on them; a person's own settings; the channels (by
// "service.notify" - access/routes.ts).

const SHOWN_DELIVERIES = 100;
const MAX_ESCALATE_MIN = 24 * 60;

export async function notifyRoutes(app: FastifyInstance): Promise<void> {
  // --- the problems
  app.get("/notify/problems", async (request) => {
    const scope = await scopeFilter(request, "processes.view");
    const [list, units, placeOf] = await Promise.all([incidents(), instanceUnits(), places()]);
    const names = new Map((await pool.query<{ id: number; name: string }>("SELECT id, COALESCE(display_name, username) AS name FROM users")).rows.map((u) => [u.id, u.name]));
    return {
      problems: list
        .filter((i) => !i.cleared_at && (!scope || scope.process(i.process_id)))
        .map((i) => ({
          id: i.id,
          processId: i.process_id,
          ...placeOf(i.process_id),
          type: i.type,
          text: i.text,
          i18n: i.i18n,
          since: i.since,
          taken: i.taken_by === null ? null : { userId: i.taken_by, by: names.get(i.taken_by) ?? null, at: i.taken_at },
          canTake: controls(request.principal!, units, i.process_id),
        })),
    };
  });
  app.post<{ Params: { id: string }; Body: { take?: boolean } }>("/notify/problems/:id/take", async (request, reply) => {
    const id = Number(request.params.id);
    const problem = (await incidents()).find((i) => i.id === id);
    const units = await instanceUnits();
    if (!problem || !sees(request.principal!, units, problem.process_id)) return reply.code(404).send({ error: "no such problem" });
    if (!controls(request.principal!, units, problem.process_id)) return reply.code(403).send({ error: "you may only watch this object" });
    const done = await takeIncidents([id], request.user.sub, request.body?.take !== false);
    return done ? { ok: true } : reply.code(409).send({ error: "someone took it already" });
  });

  // --- a person's own
  const own = async (request: FastifyRequest, reply: FastifyReply): Promise<Person | null> => {
    const p = request.principal?.guest || request.session?.guest ? undefined : (await people(request.user.sub))[0];
    if (!p) reply.code(403).send({ error: "sign in to set up notifications" });
    return p ?? null;
  };
  app.get("/notify/me", async (request) => {
    const guest = Boolean(request.principal?.guest || request.session?.guest);
    const p = guest ? undefined : (await people(request.user.sub))[0];
    const [channels, units, placeOf] = await Promise.all([channelRows(), instanceUnits(), places()]);
    const telegram = channels.find((c) => c.type === "telegram" && c.enabled);
    // the objects with something to watch: a unit and one process of it
    const objects = new Map<string, number>();
    for (const [processId, unit] of units.processUnit) if (!objects.has(unit) && !units.simulations.has(processId) && sees(request.principal!, units, processId)) objects.set(unit, processId);
    return {
      settings: p?.settings ?? DEFAULT_PERSON,
      canSave: Boolean(p),
      email: p?.email ?? null,
      telegram: p?.telegram_chat ? p.telegram_name : null,
      channels: { email: channels.some((c) => c.type === "email" && c.enabled), telegram: telegram ? (telegram.settings.username ?? null) : null, telegramSet: Boolean(telegram) },
      objects: [...objects].map(([key, processId]) => ({ key, ...placeOf(processId) })).sort((a, b) => a.name.localeCompare(b.name)),
      sending: config.notify.send,
      systemTime: new Date().toTimeString().slice(0, 5),
    };
  });
  app.put<{ Body: PersonSettings }>("/notify/me", async (request, reply) => {
    const p = await own(request, reply);
    if (!p) return reply;
    const problem = personProblem(request.body);
    if (problem) return reply.code(400).send({ error: problem });
    const settings = Object.fromEntries(Object.keys(DEFAULT_PERSON).map((k) => [k, request.body[k as keyof PersonSettings]]));
    // the summary turned on or moved - its next time, not one missed today
    const date = request.body.digestAt && request.body.digestAt !== p.settings.digestAt && request.body.digestAt <= new Date().toTimeString().slice(0, 5) ? new Date().toLocaleDateString("sv-SE") : null;
    await pool.query(
      `INSERT INTO notify_people (user_id, settings, digest_date) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET settings = $2, digest_date = COALESCE($3, notify_people.digest_date), updated_at = now()`,
      [p.id, JSON.stringify(settings), date],
    );
    return { ok: true };
  });
  app.post("/notify/me/telegram", async (request, reply) => {
    const p = await own(request, reply);
    if (!p) return reply;
    const bot = (await channelRows()).find((c) => c.type === "telegram" && c.enabled);
    if (!bot?.settings.username || !config.notify.send) return reply.code(409).send({ error: "the Telegram bot is not working here" });
    return { url: `https://t.me/${bot.settings.username}?start=${linkCode(p.id)}` };
  });
  app.delete("/notify/me/telegram", async (request, reply) => {
    const p = await own(request, reply);
    if (!p) return reply;
    await pool.query("UPDATE notify_people SET telegram_chat = NULL, telegram_name = NULL WHERE user_id = $1", [p.id]);
    return { ok: true };
  });

  const test = async (p: Person, channels: ChannelRow[]) => {
    const ctx = contextOf(p.language, await systemSettings(), await places());
    return Promise.all(
      channels.map(async (c) => {
        try {
          if (!config.notify.send) throw new Error("sending is off in this system");
          if (c.type === "webhook") await sendWebhook(c, { version: 1, event: "test", system: ctx.system });
          else await sendMessage(c, addressOf(p, c)!, testMessage(ctx));
          return { type: c.type, name: c.name, ok: true };
        } catch (err) {
          return { type: c.type, name: c.name, ok: false, error: (err as Error).message };
        }
      }),
    );
  };
  app.post("/notify/me/test", async (request, reply) => {
    const p = await own(request, reply);
    return p ? { results: await test(p, channelsOf(p, await channelRows())) } : reply;
  });

  // --- the channels and the system's settings
  const find = async (id: string) => (await channelRows()).find((c) => c.id === Number(id));
  app.get("/notify/channels", async () => ({
    channels: (await channelRows()).map(publicChannel),
    settings: await systemSettings(),
    people: (await people()).map((p) => ({ id: p.id, name: p.name, email: p.email !== null, telegram: p.telegram_chat !== null })),
    sending: config.notify.send,
    secretsAvailable: secretsAvailable(),
  }));
  app.post<{ Body: ChannelInput }>("/notify/channels", async (request, reply) => {
    const { type } = request.body ?? {};
    if (type !== "webhook" && (await channelRows()).some((c) => c.type === type)) return reply.code(409).send({ error: "there is one already" });
    try {
      return publicChannel(await saveChannel(null, request.body ?? {}));
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
  app.patch<{ Params: { id: string }; Body: ChannelInput }>("/notify/channels/:id", async (request, reply) => {
    const current = await find(request.params.id);
    if (!current) return reply.code(404).send({ error: "no such channel" });
    try {
      return publicChannel(await saveChannel(current, request.body ?? {}));
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });
  app.delete<{ Params: { id: string } }>("/notify/channels/:id", async (request, reply) => {
    const done = await pool.query("DELETE FROM notify_channels WHERE id = $1", [Number(request.params.id)]);
    return done.rowCount ? reply.code(204).send() : reply.code(404).send({ error: "no such channel" });
  });
  // to the person who asks (a webhook - to its address)
  app.post<{ Params: { id: string } }>("/notify/channels/:id/test", async (request, reply) => {
    const c = await find(request.params.id);
    if (!c) return reply.code(404).send({ error: "no such channel" });
    const p = await own(request, reply);
    if (!p) return reply;
    if (c.type !== "webhook" && !addressOf(p, c)) return { results: [{ type: c.type, name: c.name, ok: false, error: c.type === "email" ? "your profile has no email" : "your Telegram is not connected" }] };
    return { results: await test(p, [c]) };
  });
  app.put<{ Body: SystemSettings }>("/notify/settings", async (request, reply) => {
    const { name, publicUrl, escalate } = request.body ?? {};
    if (typeof name !== "string" || !name.trim() || name.length > 80) return reply.code(400).send({ error: "name is required" });
    if (publicUrl && (!URL.canParse(publicUrl) || !/^https?:$/.test(new URL(publicUrl).protocol))) return reply.code(400).send({ error: "publicUrl: an http(s) address" });
    if (escalate && !(Number.isInteger(escalate.afterMin) && escalate.afterMin > 0 && escalate.afterMin <= MAX_ESCALATE_MIN && Array.isArray(escalate.to) && escalate.to.length > 0 && escalate.to.every(Number.isInteger)))
      return reply.code(400).send({ error: `escalate: afterMin 1-${MAX_ESCALATE_MIN} and who is told` });
    await saveSystemSettings({ name: name.trim(), publicUrl: publicUrl?.trim().replace(/\/+$/, "") || null, escalate: escalate ? { afterMin: escalate.afterMin, to: escalate.to } : null }, request.user.sub);
    return { ok: true };
  });
  app.get("/notify/deliveries", async () => {
    const { rows } = await pool.query(
      `SELECT d.id, d.channel_type AS type, c.name AS channel, COALESCE(u.display_name, u.username) AS person, d.event, d.status, d.attempts, d.error, d.created_at AS "createdAt", d.done_at AS "doneAt",
              CASE WHEN d.status = 'waiting' THEN d.next_at END AS "nextAt",
              CASE WHEN d.event = 'webhook' THEN (d.message->'object'->>'name') || ': ' || (d.message->>'text') || ' - ' || (d.message->>'event') ELSE d.message->>'subject' END AS subject
       FROM notify_deliveries d LEFT JOIN notify_channels c ON c.id = d.channel_id LEFT JOIN users u ON u.id = d.user_id ORDER BY d.id DESC LIMIT ${SHOWN_DELIVERIES}`,
    );
    return { items: rows };
  });
}
