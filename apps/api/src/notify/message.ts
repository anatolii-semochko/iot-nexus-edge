import type { LinkForecast, LinkTask } from "../link/types.js";
import type { Incident } from "./rules.js";
import { notifyT, textOf } from "./texts.js";

// What a person reads: several problems in one message, the worst first; the subject alone says what happened.

const MAX_LINES = 12;

/** What is sent to a person - each channel draws it its own way. */
export interface Message {
  subject: string;
  // blocks of lines; the first line of an item - where, the second - what
  blocks: { title: string; items: { where: string; what: string; tone: "error" | "warning" | "ok" | "plain" }[]; more: string | null }[];
  // the page with the problems (null - this system's address is not set)
  link: { url: string; label: string } | null;
  // the problems the person may take, and the button's word
  take: { incidents: number[]; label: string } | null;
  footer: string;
}

export interface Place {
  name: string;
  place: string | null;
}

export interface Context {
  lang: string;
  now: Date;
  system: string;
  publicUrl: string | null;
  placeOf: (processId: number) => Place;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** The local time; another day - with the date. */
export function timeText(at: Date, now: Date): string {
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  return at.toDateString() === now.toDateString() ? time : `${pad(at.getDate())}.${pad(at.getMonth() + 1)} ${time}`;
}

const where = (p: Place) => [p.name, p.place].filter(Boolean).join(" - ");
const worstFirst = (list: Incident[]) => [...list].sort((a, b) => a.type.localeCompare(b.type) || a.since.getTime() - b.since.getTime());

function block<T>(title: string, list: T[], item: (x: T) => Message["blocks"][number]["items"][number], lang: string): Message["blocks"] {
  if (list.length === 0) return [];
  const more = list.length - MAX_LINES;
  return [{ title, items: list.slice(0, MAX_LINES).map(item), more: more > 0 ? notifyT(lang)("and {{n}} more", { n: more }) : null }];
}

const pageLink = (c: Context): Message["link"] => (c.publicUrl ? { url: `${c.publicUrl}/#/notifications`, label: notifyT(c.lang)("Open the problems") } : null);

export function problemsMessage(c: Context, x: { opened: Incident[]; escalated: Incident[]; over: Incident[]; canTake: (i: Incident) => boolean }): Message {
  const t = notifyT(c.lang);
  const line = (i: Incident) => ({ where: where(c.placeOf(i.process_id)), what: `${textOf(i, c.lang)} (${t("since {{time}}", { time: timeText(i.since, c.now) })})`, tone: i.type });
  const blocks = [
    ...block(t("Nobody has taken this yet"), worstFirst(x.escalated), line, c.lang),
    ...block(t("Problems"), worstFirst(x.opened.filter((i) => i.type === "error")), line, c.lang),
    ...block(t("Needs attention"), worstFirst(x.opened.filter((i) => i.type === "warning")), line, c.lang),
    ...block(t("Over"), x.over, (i) => ({ where: where(c.placeOf(i.process_id)), what: `${textOf(i, c.lang)} (${timeText(i.opened_at, c.now)} - ${timeText(i.cleared_at!, c.now)})`, tone: "ok" as const }), c.lang),
  ];
  const fresh = worstFirst([...x.escalated, ...x.opened]);
  const first = fresh[0] ?? x.over[0];
  const what = `${c.placeOf(first.process_id).name}: ${textOf(first, c.lang)}`;
  const rest = (fresh.length || x.over.length) - 1;
  const subject = `${fresh.length === 0 ? `${t("Over")} - ` : ""}${what}${rest > 0 ? ` (${t("and {{n}} more", { n: rest })})` : ""}`;
  const mine = fresh.filter(x.canTake).map((i) => i.id);
  return { subject, blocks, link: pageLink(c), take: mine.length > 0 ? { incidents: mine, label: t("I am on it") } : null, footer: c.system };
}

export interface DigestObject {
  name: string;
  place: string | null;
  tasks: LinkTask[];
  forecasts: LinkForecast[];
}

/** The day's summary; null - there is nothing to say. */
export function digestMessage(c: Context, x: { open: Incident[]; objects: DigestObject[] }): Message | null {
  const t = notifyT(c.lang);
  const works = x.objects.flatMap((o) => o.tasks.filter((w) => w.days !== null && w.days < 1).map((w) => ({ o, w })));
  const coming = x.objects.flatMap((o) => o.forecasts.map((f) => ({ o, f }))).sort((a, b) => a.f.days - b.f.days);
  if (x.open.length + works.length + coming.length === 0) return null;
  const blocks = [
    ...block(t("Open problems"), worstFirst(x.open), (i) => ({ where: where(c.placeOf(i.process_id)), what: textOf(i, c.lang), tone: i.type }), c.lang),
    ...block(t("Works for today"), works, ({ o, w }) => ({ where: where(o), what: [textOf(w.title, c.lang), textOf(w.detail, c.lang)].filter(Boolean).join(" - "), tone: "plain" as const }), c.lang),
    ...block(t("Going to be a problem"), coming, ({ o, f }) => ({ where: where(o), what: `${textOf(f.title, c.lang)} - ${t("in {{n}} d", { n: Math.round(f.days) })}. ${textOf(f.detail, c.lang)}`, tone: "warning" as const }), c.lang),
  ];
  const subject = `${t("The day's summary")}: ${[
    x.open.length > 0 && t("problems - {{n}}", { n: x.open.length }),
    works.length > 0 && t("works - {{n}}", { n: works.length }),
    coming.length > 0 && t("coming problems - {{n}}", { n: coming.length }),
  ]
    .filter(Boolean)
    .join(", ")}`;
  return { subject, blocks, link: pageLink(c), take: null, footer: c.system };
}

export function testMessage(c: Context): Message {
  const t = notifyT(c.lang);
  return {
    subject: t("A test from {{system}}", { system: c.system }),
    blocks: [{ title: t("It works"), items: [{ where: c.system, what: t("Notifications will come here."), tone: "ok" }], more: null }],
    link: pageLink(c),
    take: null,
    footer: c.system,
  };
}

const MARK = { error: "\u{1F534}", warning: "\u{1F7E1}", ok: "\u{1F7E2}", plain: "•" };

export const plainText = (m: Message, marks = false): string =>
  m.blocks
    .map((b) => [b.title, ...b.items.map((i) => `${marks ? MARK[i.tone] : "-"} ${i.where}\n  ${i.what}`), ...(b.more ? [b.more] : [])].join("\n"))
    .join("\n\n");

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const COLOR = { error: "#d93025", warning: "#e09b00", ok: "#1e8e3e", plain: "#8a94a0" };

export const html = (m: Message): string => `<!DOCTYPE html><html><body style="margin:0;padding:24px 12px;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
<div style="max-width:560px;margin:0 auto;padding:20px 24px;background:#ffffff;border-radius:10px">
${m.blocks
  .map(
    (b) => `<div style="margin:0 0 8px;font-size:17px;font-weight:bold">${escape(b.title)}</div>
${b.items.map((i) => `<div style="margin:0 0 10px;padding:2px 0 2px 12px;border-left:4px solid ${COLOR[i.tone]}"><div style="font-weight:bold">${escape(i.where)}</div><div style="line-height:1.4">${escape(i.what)}</div></div>`).join("\n")}
${b.more ? `<div style="color:#5f6b76">${escape(b.more)}</div>` : ""}<div style="height:12px"></div>`,
  )
  .join("\n")}
${m.link ? `<a href="${escape(m.link.url)}" style="display:inline-block;padding:10px 18px;border-radius:6px;background:#2f6fdb;color:#ffffff;text-decoration:none;font-weight:bold">${escape(m.link.label)}</a>` : ""}
<div style="margin-top:20px;color:#8a94a0;font-size:13px">${escape(m.footer)}</div>
</div></body></html>`;
