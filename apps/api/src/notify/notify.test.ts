import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

vi.mock("../config.js", () => ({ config: { notify: { send: false, localesDir: "locales", coreLocalesDir: "../ui/src/i18n/locales" }, apiPlugins: { builtinDevicesDir: "../../devices", extraDirs: [] } } }));

import { digestMessage, html, plainText, problemsMessage, type Context } from "./message.js";
import { DEFAULT_PERSON, isQuiet, personProblem, planEscalation, planPerson, planWebhook, retryAt, RETRY_MIN, type Incident, type PersonSettings } from "./rules.js";

const now = new Date(2027, 0, 1, 12, 0);
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
const incident = (x: Partial<Incident> = {}): Incident => ({ id: 1, process_id: 7, type: "error", code: "flow", text: "No flow", i18n: null, opened_at: ago(10), since: ago(10), cleared_at: null, taken_by: null, taken_at: null, ...x });
const plan = (i: Incident[], settings: Partial<PersonSettings> = {}, told: [string, Date][] = [], x: { lastAt?: Date; now?: Date } = {}) => {
  const p = planPerson({ settings: { ...DEFAULT_PERSON, enabled: true, ...settings }, incidents: i, unitOf: () => "node:1", told: new Map(told), lastAt: x.lastAt ?? null, now: x.now ?? now });
  return { opened: p.opened.map((o) => o.id), over: p.over.map((o) => o.id) };
};

describe("a person is told", () => {
  it("once the problem lasts, and once only", () => {
    expect(plan([incident({ since: ago(4) })]).opened).toEqual([]);
    expect(plan([incident()]).opened).toEqual([1]);
    expect(plan([incident()], {}, [["1:opened", ago(3)]]).opened).toEqual([]);
  });
  it("not of one that blinks: each time it lasts less than asked", () => {
    expect(plan([incident({ opened_at: ago(600), since: ago(1) })]).opened).toEqual([]);
  });
  it("nothing when off, taken by someone, of another object or too light", () => {
    expect(plan([incident()], { enabled: false }).opened).toEqual([]);
    expect(plan([incident({ taken_by: 3 })]).opened).toEqual([]);
    expect(plan([incident()], { objects: ["node:2"] }).opened).toEqual([]);
    expect(plan([incident({ type: "warning" })]).opened).toEqual([]);
    expect(plan([incident({ type: "warning" })], { level: "warning" }).opened).toEqual([1]);
  });
  it("not sooner than the gap after the last message", () => {
    expect(plan([incident()], {}, [], { lastAt: ago(2) }).opened).toEqual([]);
    expect(plan([incident()], {}, [], { lastAt: ago(6) }).opened).toEqual([1]);
  });
  it("after the quiet hours; an error at once if asked", () => {
    const night = new Date(2027, 0, 1, 2, 0);
    const i = incident({ since: new Date(2027, 0, 1, 1, 0) });
    expect(plan([i], {}, [], { now: night }).opened).toEqual([]);
    expect(plan([i], { quiet: { ...DEFAULT_PERSON.quiet!, errorsToo: true } }, [], { now: night }).opened).toEqual([1]);
    expect(plan([i], {}, [], { now: new Date(2027, 0, 1, 7, 0) }).opened).toEqual([1]);
  });
  it("that it is over - only if told of it, and once it settled", () => {
    const cleared = incident({ cleared_at: ago(20) });
    expect(plan([cleared]).over).toEqual([]);
    expect(plan([cleared], {}, [["1:opened", ago(60)]]).over).toEqual([1]);
    expect(plan([incident({ cleared_at: ago(5) })], {}, [["1:opened", ago(60)]]).over).toEqual([]);
    expect(plan([cleared], { over: false }, [["1:opened", ago(60)]]).over).toEqual([]);
  });
});

describe("the quiet hours", () => {
  it("over midnight, within a day, none", () => {
    const at = (h: number) => new Date(2027, 0, 1, h, 0);
    expect([21, 22, 3, 7].map((h) => isQuiet({ from: "22:00", to: "07:00", errorsToo: false }, at(h)))).toEqual([false, true, true, false]);
    expect([12, 13, 15].map((h) => isQuiet({ from: "13:00", to: "15:00", errorsToo: false }, at(h)))).toEqual([false, true, false]);
    expect(isQuiet({ from: "08:00", to: "08:00", errorsToo: false }, at(8))).toBe(false);
    expect(isQuiet(null, at(3))).toBe(false);
  });
});

describe("nobody reacts", () => {
  const first = new Map([[1, ago(31)]]);
  it("the others are told - of an error, told to someone long enough ago, still nobody's", () => {
    expect(planEscalation([incident()], first, new Map(), 30, now)).toHaveLength(1);
    expect(planEscalation([incident()], first, new Map(), 40, now)).toEqual([]);
    expect(planEscalation([incident()], new Map(), new Map(), 30, now)).toEqual([]);
    expect(planEscalation([incident({ taken_by: 2 })], first, new Map(), 30, now)).toEqual([]);
    expect(planEscalation([incident({ type: "warning" })], first, new Map(), 30, now)).toEqual([]);
    expect(planEscalation([incident()], first, new Map([["1:escalated", ago(1)]]), 30, now)).toEqual([]);
  });
});

describe("a webhook", () => {
  const s = { url: "https://example.org", level: "error" as const, holdMin: 1 };
  const events = (i: Incident, told: string[]) => planWebhook(s, [i], new Map(told.map((k) => [k, now])), now).map((e) => e.event);
  it("hears each event once, in order", () => {
    expect(events(incident(), [])).toEqual(["opened"]);
    expect(events(incident({ taken_by: 2 }), ["1:opened"])).toEqual(["taken"]);
    expect(events(incident({ taken_by: 2, cleared_at: ago(20) }), ["1:opened", "1:taken"])).toEqual(["over"]);
    expect(events(incident({ cleared_at: ago(20) }), [])).toEqual([]);
  });
});

it("a failed delivery is tried again, later each time, then given up", () => {
  expect(retryAt(1, now)).toEqual(new Date(now.getTime() + 60_000));
  expect(retryAt(1, now, 300)).toEqual(new Date(now.getTime() + 300_000));
  expect(retryAt(RETRY_MIN.length + 1, now)).toBeNull();
});

it("checks a person's settings", () => {
  expect(personProblem(DEFAULT_PERSON)).toBeNull();
  for (const bad of [null, {}, { ...DEFAULT_PERSON, holdMin: -1 }, { ...DEFAULT_PERSON, quiet: { from: "25:00", to: "07:00", errorsToo: false } }, { ...DEFAULT_PERSON, digestAt: "8:00" }, { ...DEFAULT_PERSON, objects: [1] }])
    expect(personProblem(bad)).not.toBeNull();
});

describe("the message", () => {
  const ctx: Context = { lang: "uk", now, system: "Demo", publicUrl: "https://demo.example.org", placeOf: () => ({ name: "Discus <Tank>", place: "library" }) };
  it("says the worst in the subject, in the person's language, and lets take what they may", () => {
    const m = problemsMessage(ctx, { opened: [incident({ id: 2, type: "warning", text: "Warm" }), incident()], escalated: [], over: [], canTake: (i) => i.id === 1 });
    expect(m.subject).toBe("Discus <Tank>: No flow (і ще 1)");
    expect(m.take?.incidents).toEqual([1]);
    expect(plainText(m)).toContain("Проблеми\n- Discus <Tank> - library\n  No flow (з 11:50)");
    expect(html(m)).toContain("Discus &lt;Tank&gt;");
  });
  it("the day's summary - only when there is something to say", () => {
    expect(digestMessage(ctx, { open: [], objects: [{ name: "A", place: null, tasks: [{ id: "w", title: { text: "Filter" }, detail: { text: "" }, days: 5, zone: null }], forecasts: [] }] })).toBeNull();
    const m = digestMessage(ctx, { open: [], objects: [{ name: "A", place: null, tasks: [{ id: "w", title: { text: "Filter" }, detail: { text: "" }, days: 0, zone: null }], forecasts: [] }] });
    expect(m?.subject).toBe("Підсумок на сьогодні: робіт - 1");
  });
});

it("every word has its translation", () => {
  const used = new Set<string>();
  for (const f of ["message.ts", "telegram.ts"]) for (const m of readFileSync(`src/notify/${f}`, "utf8").matchAll(/(?:\bt|notifyT\([^)]*\))\("((?:[^"\\]|\\.)+)"/g)) used.add(m[1]);
  expect(used.size).toBeGreaterThan(20);
  for (const file of readdirSync("locales")) {
    const words = JSON.parse(readFileSync(`locales/${file}`, "utf8")) as Record<string, string>;
    expect([...used].filter((k) => !words[k])).toEqual([]);
    expect(Object.keys(words).filter((k) => !used.has(k))).toEqual([]);
  }
});
