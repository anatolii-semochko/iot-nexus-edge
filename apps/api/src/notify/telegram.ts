import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { config } from "../config.js";
import { pool } from "../db.js";
import { instanceUnits } from "../dnpInstances.js";
import { logger } from "../logger.js";
import { channelRows, secretOf, telegram } from "./channels.js";
import { controls, incidents, people, takeIncidents, systemSettings } from "./store.js";
import { notifyT } from "./texts.js";

// The Telegram bot's incoming side. The api asks Telegram itself (long polling), so no port is opened:
// - /start <code> - a person links their chat: the code comes from their own page, lives CODE_MIN, works once;
// - /stop - the chat is unlinked;
// - the button under a message - "I am on it" - with the rights the person has in the interface.

const CODE_MIN = 15;
const POLL_S = 50;
const PAUSE_MS = 10_000;

const codes = new Map<string, { userId: number; until: number }>();

/** A new one-time code for a person (their earlier one stops working). */
export function linkCode(userId: number): string {
  for (const [code, c] of codes) if (c.userId === userId || c.until < Date.now()) codes.delete(code);
  const code = randomBytes(18).toString("base64url");
  codes.set(code, { userId, until: Date.now() + CODE_MIN * 60_000 });
  return code;
}

interface Chat {
  id: number;
  type: string;
  first_name?: string;
  username?: string;
}
interface Update {
  update_id: number;
  message?: { text?: string; chat: Chat };
  callback_query?: { id: string; data?: string; from: { id: number }; message?: { message_id: number; chat: Chat } };
}

const byChat = async (chat: number) => (await people()).find((p) => p.telegram_chat === String(chat));

async function onText(token: string, text: string, chat: Chat): Promise<void> {
  const say = (words: string) => telegram(token, "sendMessage", { chat_id: chat.id, text: words });
  const [command, code = ""] = text.trim().split(/\s+/);
  const system = (await systemSettings()).name;
  if (command === "/stop") {
    const p = await byChat(chat.id);
    if (!p) return;
    await pool.query("UPDATE notify_people SET telegram_chat = NULL, telegram_name = NULL WHERE user_id = $1", [p.id]);
    await say(notifyT(p.language)("Disconnected - no more notifications here."));
    return;
  }
  if (command !== "/start") return;
  const known = codes.get(code);
  // a group would show one person's problems to everybody in it
  if (!known || known.until < Date.now() || chat.type !== "private") {
    await say(notifyT("en")("This bot brings notifications from {{system}}. Connect it on your Notifications page there.", { system }));
    return;
  }
  codes.delete(code);
  const p = (await people(known.userId))[0];
  if (!p) return;
  await pool.query("UPDATE notify_people SET telegram_chat = NULL, telegram_name = NULL WHERE telegram_chat = $1", [String(chat.id)]);
  await pool.query(
    `INSERT INTO notify_people (user_id, telegram_chat, telegram_name) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET telegram_chat = $2, telegram_name = $3, updated_at = now()`,
    [p.id, String(chat.id), chat.username ? `@${chat.username}` : (chat.first_name ?? "Telegram")],
  );
  await say(notifyT(p.language)("Connected to {{system}}. Notifications for {{name}} will come here.", { system, name: p.name }));
}

async function onButton(token: string, q: NonNullable<Update["callback_query"]>): Promise<void> {
  const p = await byChat(q.from.id);
  const delivery = /^take:(\d{1,9})$/.exec(q.data ?? "")?.[1];
  const row = p && delivery ? (await pool.query<{ message: { take: { incidents: number[] } | null } }>("SELECT message FROM notify_deliveries WHERE id = $1 AND user_id = $2", [Number(delivery), p.id])).rows[0] : undefined;
  if (!p || !row) {
    await telegram(token, "answerCallbackQuery", { callback_query_id: q.id });
    return;
  }
  const t = notifyT(p.language);
  const units = await instanceUnits();
  const asked = new Set(row.message.take?.incidents ?? []);
  // the rights of now, not of when the message was sent
  const mine = (await incidents()).filter((i) => asked.has(i.id) && controls(p.principal, units, i.process_id));
  const taken = await takeIncidents(mine.map((i) => i.id), p.id, true);
  const others = [...new Set(mine.filter((i) => i.taken_by !== null && i.taken_by !== p.id).map((i) => i.taken_by!))];
  const other = others.length > 0 ? (await people(others[0]))[0]?.name : null;
  await telegram(token, "answerCallbackQuery", {
    callback_query_id: q.id,
    text: taken > 0 ? t("It is yours. The others see it.") : other ? t("{{name}} is on it already.", { name: other }) : t("Nothing to take any more."),
  });
  if (q.message) await telegram(token, "editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
}

async function poll(): Promise<void> {
  let offset = 0;
  let of: string | null = null;
  let failed = false;
  for (;;) {
    try {
      const channel = (await channelRows()).find((c) => c.type === "telegram" && c.enabled);
      const token = channel ? secretOf(channel) : null;
      if (!token) {
        await sleep(PAUSE_MS);
        continue;
      }
      if (token !== of) [offset, of] = [0, token];
      const updates = await telegram<Update[]>(token, "getUpdates", { offset, timeout: POLL_S, allowed_updates: ["message", "callback_query"] }, (POLL_S + 15) * 1000);
      failed = false;
      for (const u of updates) {
        offset = u.update_id + 1;
        try {
          if (u.message?.text) await onText(token, u.message.text, u.message.chat);
          else if (u.callback_query) await onButton(token, u.callback_query);
        } catch (err) {
          logger.warn({ reason: (err as Error).message }, "a Telegram message was not answered");
        }
      }
    } catch (err) {
      if (!failed) logger.warn({ reason: (err as Error).message }, "Telegram does not answer - trying on");
      failed = true;
      await sleep(PAUSE_MS);
    }
  }
}

export function startTelegram(): void {
  if (config.notify.send) void poll();
}
