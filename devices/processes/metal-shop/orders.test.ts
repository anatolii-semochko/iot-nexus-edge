import { describe, expect, it } from "vitest";
import { ORDERS, newBook, ordersStep, ordersView } from "./orders.ts";

const t0 = Date.UTC(2026, 10, 29, 8);
const jobs = [
  { part: "Housing", qty: 10, cycleS: 60 },
  { part: "Bracket", qty: 20, cycleS: 30 },
];
const mach = (done: number, part = "Housing", program = "A") => [{ name: "CNC 1", part, program, done }];

describe("the orders", () => {
  it("fills the demo's book, the parts in turn, due after the forecast", () => {
    const book = newBook();
    ordersStep(ORDERS, book, [], jobs, t0, true, () => 0.5);
    expect(book.orders).toHaveLength(ORDERS.openMin);
    expect(book.orders.map((o) => o.part).slice(0, 3)).toEqual(["Housing", "Bracket", "Housing"]);
    // the norm's pace: 3600 / (60 * 8) = 7.5 parts / h - 10 parts in 80 min, due at 1.4 times that
    expect((book.orders[0].dueAt - t0) / 60_000).toBeCloseTo(80 * 1.4, 0);
  });

  it("counts the parts made into the earliest due order, closes it, forecasts by the pace", () => {
    const book = newBook();
    ordersStep(ORDERS, book, mach(0), jobs, t0, true, () => 0.5);
    const first = book.orders[0];
    ordersStep(ORDERS, book, mach(6), jobs, t0 + 30 * 60_000, true, () => 0.5);
    expect(first.made).toBe(6);
    // 6 parts in 30 min - 12 / h: 4 left - 20 min
    const v = ordersView(ORDERS, book, jobs, t0 + 30 * 60_000).find((o) => o.id === first.id)!;
    expect((v.etaAt! - (t0 + 30 * 60_000)) / 60_000).toBeCloseTo(20, 0);
    expect(v.status).toBe("ok");
    // a new job on the machine - its done counted from 0; the rest into the next Housing order
    ordersStep(ORDERS, book, mach(10), jobs, t0 + 50 * 60_000, true, () => 0.5);
    ordersStep(ORDERS, book, mach(3, "Housing", "B"), jobs, t0 + 60 * 60_000, true, () => 0.5);
    expect(first.doneAt).toBe(t0 + 50 * 60_000);
    expect(book.orders.filter((o) => o.part === "Housing" && o.doneAt === null)[0].made).toBe(3);
  });

  it("marks an order past its due date late", () => {
    const book = newBook();
    ordersStep(ORDERS, book, [], jobs, t0, true, () => 0.5);
    const v = ordersView(ORDERS, book, jobs, book.orders[0].dueAt + 1000);
    expect(v.find((o) => o.id === book.orders[0].id)?.status).toBe("late");
  });
});
