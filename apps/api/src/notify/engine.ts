import { dueOccurrence } from "../ai/calendarTime.js";
import { config } from "../config.js";
import { pool } from "../db.js";
import { instanceUnits, type UnitMap } from "../dnpInstances.js";
import { linkKinds, localObjects } from "../link/objects.js";
import { remoteSystems } from "../link/remote.js";
import { logger } from "../logger.js";
import { channelRows, SendError, sendMessage, sendWebhook, type ChannelRow } from "./channels.js";
import { digestMessage, problemsMessage, type DigestObject, type Message } from "./message.js";
import { planEscalation, planPerson, planWebhook, retryAt, SETTLE_MIN, type Incident, type Told } from "./rules.js";
import { contextOf, controls, incidents, people, places, sees, systemSettings, type Person } from "./store.js";
import { startTelegram } from "./telegram.js";

// The notifications (docs/NOTIFICATIONS.md): every TICK_MS the open warnings and errors of the log become problems
// (notify_incidents), the rules (rules.ts) say who is told what, the messages go to a queue (notify_deliveries) and out of
// it. Everything is in the database: a restart neither repeats a message nor loses one.

const TICK_MS = 15_000;
const CATCH_UP_MIN = 60;
const SEND_AT_ONCE = 20;
const CLEAN_MS = 60 * 60_000;

/** The log's open rows -> the problems: new, back within SETTLE_MIN (the same one), cleared, over for good. */
async function syncIncidents(): Promise<void> {
  // a simulation's own messages are not a site's problems
  const open = `SELECT m.process_id, m.type, m.code, m.text, m.i18n, m.created_at, m.hidden, m.hidden_by, m.hidden_at FROM log_messages m
    JOIN processes p ON p.id = m.process_id AND p.type <> 'simulation' WHERE m.resolved_at IS NULL AND m.type IN ('warning', 'error')`;
  await pool.query(`UPDATE notify_incidents SET closed = true WHERE NOT closed AND cleared_at < now() - make_interval(mins => $1)`, [SETTLE_MIN]);
  // one hidden in the interface was seen by a person - as good as taken
  await pool.query(
    `INSERT INTO notify_incidents AS i (process_id, type, code, text, i18n, opened_at, since, taken_by, taken_at)
     SELECT process_id, type, code, text, i18n, created_at, created_at, CASE WHEN hidden THEN hidden_by END, CASE WHEN hidden THEN hidden_at END FROM (${open}) o
     ON CONFLICT (process_id, type, code) WHERE NOT closed DO UPDATE SET
       text = EXCLUDED.text, i18n = EXCLUDED.i18n, since = EXCLUDED.since, cleared_at = NULL,
       taken_by = COALESCE(i.taken_by, EXCLUDED.taken_by), taken_at = COALESCE(i.taken_at, EXCLUDED.taken_at)
     WHERE i.text <> EXCLUDED.text OR i.since <> EXCLUDED.since OR i.cleared_at IS NOT NULL OR (i.taken_by IS NULL AND EXCLUDED.taken_by IS NOT NULL)`,
  );
  await pool.query(
    `UPDATE notify_incidents i SET cleared_at = now() WHERE NOT closed AND cleared_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM (${open}) o WHERE o.process_id = i.process_id AND o.type = i.type AND o.code = i.code)`,
  );
}

interface State {
  list: Incident[];
  told: Map<string, Told>; // by recipient
  firstTold: Map<number, Date>;
  lastAt: Map<number, Date>; // by person
}

async function readState(): Promise<State> {
  const list = await incidents();
  const [told, last] = await Promise.all([
    pool.query<{ incident_id: number; recipient: string; event: string; at: Date }>("SELECT t.* FROM notify_told t JOIN notify_incidents i ON i.id = t.incident_id WHERE NOT i.closed"),
    pool.query<{ user_id: number; at: Date }>("SELECT user_id, max(created_at) AS at FROM notify_deliveries WHERE event = 'problems' AND created_at > now() - interval '1 hour' AND user_id IS NOT NULL GROUP BY user_id"),
  ]);
  const state: State = { list, told: new Map(), firstTold: new Map(), lastAt: new Map(last.rows.map((r) => [r.user_id, r.at])) };
  for (const r of told.rows) {
    if (!state.told.has(r.recipient)) state.told.set(r.recipient, new Map());
    state.told.get(r.recipient)!.set(`${r.incident_id}:${r.event}`, r.at);
    const first = state.firstTold.get(r.incident_id);
    if (r.event === "opened" && r.recipient.startsWith("user:") && (!first || r.at < first)) state.firstTold.set(r.incident_id, r.at);
  }
  return state;
}

/** Queues messages and remembers who was told what - both or neither. */
async function queue(recipient: string, told: { incident: number; event: string }[], deliveries: { channel: ChannelRow; userId: number | null; event: string; message: object }[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const t of told) await client.query("INSERT INTO notify_told (incident_id, recipient, event) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [t.incident, recipient, t.event]);
    for (const d of deliveries)
      await client.query(
        "INSERT INTO notify_deliveries (channel_id, channel_type, user_id, event, message, status, done_at) VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 = 'held' THEN now() END)",
        [d.channel.id, d.channel.type, d.userId, d.event, JSON.stringify(d.message), config.notify.send ? "waiting" : "held"],
      );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** A person's address in a channel (null - none there). */
export const addressOf = (p: Pick<Person, "email" | "telegram_chat">, c: ChannelRow): string | null => (c.type === "email" ? p.email : c.type === "telegram" ? p.telegram_chat : null);

/** The channels a person is reached by now: those they chose; `any` - chosen or not. */
export const channelsOf = (p: Person, channels: ChannelRow[], any = false): ChannelRow[] =>
  channels.filter((c) => c.enabled && addressOf(p, c) !== null && (any || (c.type === "email" ? p.settings.email : p.settings.telegram)));

async function digestObjects(p: Person, units: UnitMap): Promise<DigestObject[]> {
  const local = (await Promise.all(linkKinds().map((k) => localObjects(k)))).flat().map((o) => ({ o, processId: o.processId }));
  const remote = [...(await remoteSystems())].flatMap(([processId, s]) => (s.report?.objects ?? []).map((o) => ({ o, processId })));
  const wanted = (processId: number) => p.settings.objects === null || p.settings.objects.includes(units.processUnit.get(processId) ?? "");
  return [...local, ...remote].filter((x) => sees(p.principal, units, x.processId) && wanted(x.processId)).map(({ o }) => ({ name: o.name, place: o.place, tasks: o.tasks, forecasts: o.forecasts }));
}

async function plan(): Promise<void> {
  const channels = await channelRows();
  const now = new Date();
  const [system, units, placeOf, state, everyone] = await Promise.all([systemSettings(), instanceUnits(), places(), readState(), people()]);
  const unitOf = (i: Incident) => units.processUnit.get(i.process_id) ?? null;

  for (const p of everyone) {
    const recipient = `user:${p.id}`;
    const told: Told = state.told.get(recipient) ?? new Map();
    const visible = state.list.filter((i) => sees(p.principal, units, i.process_id));
    const own = channelsOf(p, channels);
    // told of nothing while there is nowhere to tell - it waits for the channel
    const { opened, over } = own.length > 0 ? planPerson({ settings: p.settings, incidents: visible, unitOf, told, lastAt: state.lastAt.get(p.id) ?? null, now }) : { opened: [], over: [] };
    const backup = system.escalate?.to.includes(p.id) ? channelsOf(p, channels, true) : [];
    const escalated = backup.length > 0 ? planEscalation(visible, state.firstTold, told, system.escalate!.afterMin, now) : [];
    const ctx = contextOf(p.language, system, placeOf, now);
    if (opened.length + over.length + escalated.length > 0) {
      const late = new Set(escalated.map((i) => i.id));
      const message = problemsMessage(ctx, { opened: opened.filter((i) => !late.has(i.id)), escalated, over, canTake: (i) => controls(p.principal, units, i.process_id) });
      await queue(
        recipient,
        [...opened.map((i) => ({ incident: i.id, event: "opened" })), ...escalated.flatMap((i) => [{ incident: i.id, event: "escalated" }, { incident: i.id, event: "opened" }]), ...over.map((i) => ({ incident: i.id, event: "over" }))],
        (escalated.length > 0 ? backup : own).map((channel) => ({ channel, userId: p.id, event: "problems", message })),
      );
    }
    if (p.settings.enabled && p.settings.digestAt && own.length > 0) {
      const date = dueOccurrence({ repeat: "day", weekday: null, month_day: null, month: null, time: p.settings.digestAt, last_run_date: p.digest_date }, now.getTime(), CATCH_UP_MIN);
      if (!date) continue;
      await pool.query("UPDATE notify_people SET digest_date = $2 WHERE user_id = $1", [p.id, date]);
      const wanted = visible.filter((i) => !i.cleared_at && (p.settings.objects === null || p.settings.objects.includes(unitOf(i) ?? "")));
      const message = digestMessage(ctx, { open: wanted, objects: await digestObjects(p, units) });
      if (message) await queue(recipient, [], own.map((channel) => ({ channel, userId: p.id, event: "digest", message })));
    }
  }

  const nameOf = new Map(everyone.map((p) => [p.id, p.name]));
  for (const c of channels.filter((x) => x.type === "webhook" && x.enabled)) {
    const recipient = `channel:${c.id}`;
    for (const { event, incident: i } of planWebhook(c.settings, state.list, state.told.get(recipient) ?? new Map(), now)) {
      const body = {
        version: 1,
        event,
        id: i.id,
        system: system.name,
        object: placeOf(i.process_id),
        processId: i.process_id,
        type: i.type,
        code: i.code,
        text: i.text,
        since: i.since,
        takenBy: i.taken_by === null ? null : (nameOf.get(i.taken_by) ?? null),
        overAt: event === "over" ? i.cleared_at : null,
      };
      await queue(recipient, [{ incident: i.id, event }], [{ channel: c, userId: null, event: "webhook", message: body }]);
    }
  }
}

interface DeliveryRow {
  id: number;
  channel_id: number | null;
  user_id: number | null;
  message: Message;
  attempts: number;
}

async function send(): Promise<void> {
  if (!config.notify.send) {
    // what was queued while the sending was on - not sent later as news when it is on again
    await pool.query("UPDATE notify_deliveries SET status = 'held', done_at = now() WHERE status = 'waiting'");
    return;
  }
  const { rows } = await pool.query<DeliveryRow>("SELECT id, channel_id, user_id, message, attempts FROM notify_deliveries WHERE status = 'waiting' AND next_at <= now() ORDER BY id LIMIT $1", [SEND_AT_ONCE]);
  if (rows.length === 0) return;
  const channels = new Map((await channelRows()).map((c) => [c.id, c]));
  await Promise.all(
    rows.map(async (d) => {
      const attempts = d.attempts + 1;
      try {
        const c = d.channel_id === null ? undefined : channels.get(d.channel_id);
        if (!c?.enabled) throw new SendError("the channel is off", true);
        if (c.type === "webhook") await sendWebhook(c, { delivery: d.id, ...d.message });
        else {
          // the address of now, and only while the person is still here
          const p = d.user_id === null ? undefined : (await people(d.user_id))[0];
          const address = p ? addressOf(p, c) : null;
          if (!address) throw new SendError("the person has no address here any more", true);
          await sendMessage(c, address, d.message, d.id);
        }
        await pool.query("UPDATE notify_deliveries SET status = 'sent', attempts = $2, error = NULL, done_at = now() WHERE id = $1", [d.id, attempts]);
      } catch (err) {
        const e = err as SendError;
        const next = e.final ? null : retryAt(attempts, new Date(), e.retryAfterS);
        logger.warn({ delivery: d.id, attempts, reason: e.message, next }, "a notification was not sent");
        await pool.query("UPDATE notify_deliveries SET status = $2, attempts = $3, error = $4, next_at = COALESCE($5, next_at), done_at = CASE WHEN $2 = 'failed' THEN now() END WHERE id = $1", [
          d.id,
          next ? "waiting" : "failed",
          attempts,
          e.message.slice(0, 500),
          next,
        ]);
      }
    }),
  );
}

async function clean(): Promise<void> {
  await pool.query("DELETE FROM notify_deliveries WHERE created_at < now() - make_interval(days => $1)", [config.notify.keepDays]);
  await pool.query("DELETE FROM notify_incidents WHERE closed AND cleared_at < now() - make_interval(days => $1)", [config.notify.keepDays]);
}

export function startNotifications(): void {
  let cleanedAt = 0;
  const run = async () => {
    try {
      await syncIncidents();
      await plan();
      await send();
      if (Date.now() - cleanedAt > CLEAN_MS) {
        await clean();
        cleanedAt = Date.now();
      }
    } catch (err) {
      logger.warn({ err }, "the notifications were not worked out - trying again");
    }
    // the next one after this one is done - never two at once
    setTimeout(() => void run(), TICK_MS);
  };
  setTimeout(() => void run(), TICK_MS);
  startTelegram();
}
