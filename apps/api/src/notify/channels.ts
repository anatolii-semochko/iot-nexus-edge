import { createHmac } from "node:crypto";

import nodemailer from "nodemailer";

import { decryptSecret, encryptSecret, secretsAvailable } from "../ai/secrets.js";
import { config } from "../config.js";
import { pool } from "../db.js";
import { html, plainText, type Message } from "./message.js";

// The channels: a mail server, a Telegram bot, webhooks - their settings (Service -> Config -> Notifications) and the
// sending itself. A secret never leaves the api; an error's text never carries one.

export const CHANNEL_TYPES = ["email", "telegram", "webhook"] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

/* eslint-disable @typescript-eslint/no-explicit-any -- each type has settings of its own (channelProblem checks them) */
export interface ChannelRow {
  id: number;
  type: ChannelType;
  name: string;
  settings: any;
  secret_enc: string | null;
  enabled: boolean;
}

export const channelRows = async (): Promise<ChannelRow[]> => (await pool.query<ChannelRow>("SELECT * FROM notify_channels ORDER BY id")).rows;
export const publicChannel = ({ secret_enc, ...c }: ChannelRow) => ({ ...c, hasSecret: secret_enc !== null });

export interface ChannelInput {
  type?: ChannelType;
  name?: string;
  settings?: any;
  // a new one; undefined - the stored one stays; null - removed
  secret?: string | null;
  enabled?: boolean;
}

const ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** What is wrong with a channel (null - nothing). `hasSecret` - one will be there after the change. */
export function channelProblem(type: ChannelType, name: unknown, s: any, hasSecret: boolean): string | null {
  if (typeof name !== "string" || !name.trim()) return "name is required";
  if (!s || typeof s !== "object") return "settings are required";
  if (type === "email") {
    if (typeof s.host !== "string" || !/^[\w.-]+$/.test(s.host)) return "the mail server's address is required";
    if (!Number.isInteger(s.port) || s.port < 1 || s.port > 65535) return "port: 1-65535";
    if (!["tls", "starttls", "none"].includes(s.security)) return "security: tls, starttls or none";
    if (typeof s.from !== "string" || !ADDRESS.test(s.from)) return "the sender's address is required";
  }
  if (type === "telegram" && !hasSecret) return "the bot's token is required";
  if (type === "webhook") {
    if (!URL.canParse(s.url) || !/^https?:$/.test(new URL(s.url).protocol)) return "url: an http(s) address";
    if (!["warning", "error"].includes(s.level)) return "level: warning or error";
    if (!Number.isInteger(s.holdMin) || s.holdMin < 0 || s.holdMin > 1440) return "holdMin: 0-1440";
  }
  return null;
}

// only the known settings are kept
const FIELDS: Record<ChannelType, string[]> = { email: ["host", "port", "security", "user", "from"], telegram: ["username"], webhook: ["url", "level", "holdMin"] };

/** Saves a channel (a new one - without `current`); throws what is wrong with it. */
export async function saveChannel(current: ChannelRow | null, input: ChannelInput): Promise<ChannelRow> {
  const type = current?.type ?? input.type!;
  if (!CHANNEL_TYPES.includes(type)) throw new Error(`type: ${CHANNEL_TYPES.join(", ")}`);
  const name = input.name ?? current?.name;
  const merged = { ...current?.settings, ...input.settings };
  const settings = Object.fromEntries(FIELDS[type].filter((f) => merged[f] !== undefined).map((f) => [f, typeof merged[f] === "string" ? merged[f].trim() : merged[f]]));
  const secret = input.secret === undefined ? undefined : input.secret?.trim() || null;
  if (secret && !secretsAvailable()) throw new Error("AI_SECRETS_KEY is not set in .env - a password can't be stored");
  const problem = channelProblem(type, name, settings, secret === undefined ? Boolean(current?.secret_enc) : secret !== null);
  if (problem) throw new Error(problem);
  // the bot says its own name - and that the token is right
  if (type === "telegram" && secret && config.notify.send) settings.username = (await telegram<{ username: string }>(secret, "getMe")).username;
  const enc = secret === undefined ? (current?.secret_enc ?? null) : secret === null ? null : encryptSecret(secret);
  const values = [name!.trim(), JSON.stringify(settings), enc, input.enabled ?? current?.enabled ?? true];
  const { rows } = current
    ? await pool.query<ChannelRow>("UPDATE notify_channels SET name = $1, settings = $2, secret_enc = $3, enabled = $4, updated_at = now() WHERE id = $5 RETURNING *", [...values, current.id])
    : await pool.query<ChannelRow>("INSERT INTO notify_channels (name, settings, secret_enc, enabled, type) VALUES ($1, $2, $3, $4, $5) RETURNING *", [...values, type]);
  return rows[0];
}

/** A failure to send: `final` - trying again is no use. */
export class SendError extends Error {
  constructor(
    message: string,
    readonly final = false,
    readonly retryAfterS?: number,
  ) {
    super(message);
  }
}

export const secretOf = (c: ChannelRow): string | null => (c.secret_enc ? decryptSecret(c.secret_enc) : null);

const reason = (err: unknown) => {
  const e = err as Error & { cause?: { code?: string }; code?: string };
  return e.cause?.code ?? e.code ?? e.name;
};

/** A call of the Telegram bot interface. */
export async function telegram<T>(token: string, method: string, body: object = {}, timeoutMs = config.notify.timeoutMs): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${config.notify.telegramUrl}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    // the error names the address - and the token in it
    throw new SendError(`Telegram is not reached (${reason(err)})`);
  }
  const answer = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } };
  if (answer.ok) return answer.result as T;
  throw new SendError(`Telegram: ${answer.description ?? res.status}`, res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 409, answer.parameters?.retry_after);
}

const TELEGRAM_MAX = 4000;
// Telegram takes only an address the internet knows for a button
const isPublic = (url: string) => URL.canParse(url) && new URL(url).hostname.includes(".") && !/^[\d.]+$/.test(new URL(url).hostname);

async function sendTelegram(c: ChannelRow, chat: string, m: Message, deliveryId: number | null): Promise<void> {
  const body = plainText(m, true);
  const buttons = [
    ...(m.take && deliveryId !== null ? [{ text: m.take.label, callback_data: `take:${deliveryId}` }] : []),
    ...(m.link && isPublic(m.link.url) ? [{ text: m.link.label, url: m.link.url }] : []),
  ];
  await telegram(secretOf(c)!, "sendMessage", {
    chat_id: chat,
    text: `${body.length > TELEGRAM_MAX ? `${body.slice(0, TELEGRAM_MAX)}…` : body}\n\n${m.footer}`,
    link_preview_options: { is_disabled: true },
    ...(buttons.length > 0 ? { reply_markup: { inline_keyboard: [buttons] } } : {}),
  });
}

async function sendEmail(c: ChannelRow, to: string, m: Message): Promise<void> {
  const s = c.settings;
  const pass = secretOf(c);
  const transport = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.security === "tls",
    requireTLS: s.security === "starttls",
    ignoreTLS: s.security === "none",
    ...(s.user ? { auth: { user: s.user, pass: pass ?? "" } } : {}),
    connectionTimeout: config.notify.timeoutMs,
    greetingTimeout: config.notify.timeoutMs,
    socketTimeout: config.notify.timeoutMs,
  });
  try {
    await transport.sendMail({
      from: { name: c.name, address: s.from },
      to,
      subject: m.subject,
      text: [plainText(m), ...(m.link ? [m.link.url] : []), m.footer].join("\n\n"),
      html: html(m),
      // an answering machine doesn't answer it
      headers: { "Auto-Submitted": "auto-generated" },
    });
  } catch (err) {
    const e = err as Error & { code?: string; responseCode?: number };
    throw new SendError(`Mail: ${e.message}`.slice(0, 300), e.code === "EENVELOPE" && (e.responseCode ?? 0) >= 500);
  } finally {
    transport.close();
  }
}

/** One event to a webhook; signed when it has a key: X-Rasbora-Signature - sha256=<HMAC of the body>. */
export async function sendWebhook(c: ChannelRow, body: object): Promise<void> {
  const text = JSON.stringify(body);
  const key = secretOf(c);
  let res: Response;
  try {
    res = await fetch(c.settings.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Rasbora", ...(key ? { "X-Rasbora-Signature": `sha256=${createHmac("sha256", key).update(text).digest("hex")}` } : {}) },
      body: text,
      redirect: "error",
      signal: AbortSignal.timeout(config.notify.timeoutMs),
    });
  } catch (err) {
    throw new SendError(`the address is not reached (${reason(err)})`);
  }
  await res.body?.cancel();
  if (!res.ok) throw new SendError(`the other side answered ${res.status}`);
}

/** A message to a person by a channel: `address` - their email / Telegram chat. */
export const sendMessage = (c: ChannelRow, address: string, m: Message, deliveryId: number | null = null): Promise<void> =>
  c.type === "email" ? sendEmail(c, address, m) : sendTelegram(c, address, m, deliveryId);
