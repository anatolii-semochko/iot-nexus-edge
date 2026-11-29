/**
 * The orders and the plan (iot AGENTS_TO_DO.md 2026-11-29, item 6.1 - the user: a demo, it bears a simple model):
 * a layer over the machining - its machines keep their jobs in turn; the shop counts each part machined (a
 * machine's `done` going up on its job) into the open orders of that part (the earliest due first), and forecasts
 * each open order's end by the part's pace (its parts over the last `paceMin`; none yet - its cycle's norm with the
 * shop's waits). The demo's book fills itself: fewer than `openMin` open - a new order for the part next in turn,
 * its quantity a job's run, its due date the forecast's end with `slack` to spare (some come out tight - a demo
 * shows the risk too). A real shop's orders - the config's `list` (the book then never fills itself).
 */

export interface OrderSpec {
  openMin: number; // the demo's book: open orders kept at least
  slack: number; // the due date: the forecast's lead times this (1 - just in time)
  slackSpread: number; // +- of it, at random (some orders tight)
  paceMin: number; // the pace's window, min
  waitFactor: number; // the pace with no history: the cycle's norm times this (the machines' waits for the operator)
  doneKept: number; // the finished orders kept
  customers: string[];
}

export const ORDERS: OrderSpec = {
  openMin: 5,
  slack: 1.4,
  slackSpread: 0.5,
  paceMin: 60,
  waitFactor: 8,
  doneKept: 12,
  customers: ["Customer A", "Customer B", "Customer C", "Customer D", "Customer E"],
};

export interface Order {
  id: string;
  customer: string;
  part: string;
  qty: number;
  made: number;
  createdAt: number;
  dueAt: number;
  doneAt: number | null;
}

export interface OrderBook {
  orders: Order[];
  serial: number;
  // each machine's job and its `done` last seen (the parts made since)
  seen: Record<string, { program: string; done: number }>;
  // the parts made lately: [at, part, n] (the pace)
  made: [number, string, number][];
  // the part next in turn for the demo's new order
  turn: number;
  // the first look at the machines (the pace's window no longer than the time watched)
  since: number | null;
}

export interface JobInfo {
  part: string;
  qty: number;
  cycleS: number;
}

export const newBook = (saved?: any): OrderBook => ({
  orders: Array.isArray(saved?.orders) ? saved.orders : [],
  serial: Number(saved?.serial) || 0,
  seen: saved?.seen && typeof saved.seen === "object" ? saved.seen : {},
  made: Array.isArray(saved?.made) ? saved.made : [],
  turn: Number(saved?.turn) || 0,
  since: Number(saved?.since) || null,
});

/** The parts made since the last look (each machine's `done` on the same job, or all of it on a new one). */
export function partsMade(book: OrderBook, machines: any[], now: number) {
  book.since = book.since ?? now;
  for (const m of machines ?? []) {
    if (!m?.name || !m.part || !Number.isFinite(m.done)) continue;
    const was = book.seen[m.name];
    const n = was && was.program === m.program ? Math.max(0, m.done - was.done) : was ? m.done : 0;
    book.seen[m.name] = { program: m.program, done: m.done };
    if (n > 0) book.made.push([now, m.part, n]);
  }
}

/** The part's pace, parts per hour (its parts in the window; none - the norm of its job's cycle with the waits). */
export function paceOf(spec: OrderSpec, book: OrderBook, part: string, jobs: JobInfo[], now: number): number {
  const from = now - spec.paceMin * 60_000;
  const n = book.made.filter(([t, p]) => t >= from && p === part).reduce((a, [, , k]) => a + k, 0);
  const spanH = (now - Math.max(from, book.since ?? now)) / 3_600_000;
  if (n > 0 && spanH > 0) return n / spanH;
  const job = jobs.find((j) => j.part === part);
  return job && job.cycleS > 0 ? 3600 / (job.cycleS * spec.waitFactor) : 0;
}

/** The orders' forecast: each open one's end (ms; null - no pace) by its part's pace, the earlier due first. */
export function forecast(spec: OrderSpec, book: OrderBook, jobs: JobInfo[], now: number) {
  const ahead: Record<string, number> = {};
  const out = new Map<string, number | null>();
  for (const o of openOrders(book)) {
    ahead[o.part] = (ahead[o.part] ?? 0) + (o.qty - o.made);
    const pace = paceOf(spec, book, o.part, jobs, now);
    out.set(o.id, pace > 0 ? now + (ahead[o.part] / pace) * 3_600_000 : null);
  }
  return out;
}

export const openOrders = (book: OrderBook) => book.orders.filter((o) => o.doneAt === null).sort((a, z) => a.dueAt - z.dueAt);

/** One tick: the parts made into the orders (the earliest due first), the done ones closed, the demo's book filled
 * (`fill` - no configured list); `rand` - 0..1 (the tests pass their own). */
export function ordersStep(spec: OrderSpec, book: OrderBook, machines: any[], jobs: JobInfo[], now: number, fill: boolean, rand = Math.random) {
  const before = book.made.length;
  partsMade(book, machines, now);
  for (const [, part, n] of book.made.slice(before)) {
    let left = n;
    for (const o of openOrders(book)) {
      if (o.part !== part || left <= 0) continue;
      const k = Math.min(left, o.qty - o.made);
      o.made += k;
      left -= k;
      if (o.made >= o.qty) o.doneAt = now;
    }
  }
  book.made = book.made.filter(([t]) => t >= now - spec.paceMin * 60_000);
  const parts = [...new Set(jobs.map((j) => j.part))];
  while (fill && parts.length && openOrders(book).length < spec.openMin) {
    const part = parts[book.turn % parts.length];
    book.turn += 1;
    book.serial += 1;
    const job = jobs.find((j) => j.part === part)!;
    const o: Order = { id: `PO-${String(book.serial).padStart(4, "0")}`, customer: spec.customers[book.serial % spec.customers.length] ?? "", part, qty: job.qty, made: 0, createdAt: now, dueAt: now, doneAt: null };
    book.orders.push(o);
    const end = forecast(spec, book, jobs, now).get(o.id) ?? now + 3_600_000;
    o.dueAt = Math.round(now + (end - now) * Math.max(0.5, spec.slack + (rand() * 2 - 1) * spec.slackSpread));
  }
  const done = book.orders.filter((o) => o.doneAt !== null).sort((a, z) => (a.doneAt ?? 0) - (z.doneAt ?? 0));
  const gone = new Set(done.slice(0, Math.max(0, done.length - spec.doneKept)).map((o) => o.id));
  book.orders = book.orders.filter((o) => !gone.has(o.id));
}

/** The orders for the panel: each with its forecast end and its risk - "done" / "late" (the due date past) /
 * "risk" (the forecast past it) / "ok". */
export function ordersView(spec: OrderSpec, book: OrderBook, jobs: JobInfo[], now: number) {
  const eta = forecast(spec, book, jobs, now);
  return book.orders
    .map((o) => {
      const end = o.doneAt ?? eta.get(o.id) ?? null;
      const status = o.doneAt !== null ? (o.doneAt <= o.dueAt ? "done" : "done late") : now > o.dueAt ? "late" : end !== null && end > o.dueAt ? "risk" : "ok";
      return { ...o, etaAt: end === null ? null : Math.round(end), status };
    })
    .sort((a, z) => (a.doneAt === null ? 0 : 1) - (z.doneAt === null ? 0 : 1) || a.dueAt - z.dueAt);
}
