import { describe, expect, it } from "vitest";

import { tickBudgetOf, tickIntervalOf } from "./tickTiming.js";

describe("tick timing", () => {
  it("is one second unless set", () => {
    expect(tickIntervalOf(undefined)).toBe(1000);
    expect(tickIntervalOf("")).toBe(1000);
    expect(tickIntervalOf("fast")).toBe(1000);
  });

  it("stays between 0.5 and 5 seconds", () => {
    expect(tickIntervalOf("500")).toBe(500);
    expect(tickIntervalOf("2500")).toBe(2500);
    expect(tickIntervalOf("0")).toBe(500);
    expect(tickIntervalOf("100")).toBe(500);
    expect(tickIntervalOf("60000")).toBe(5000);
  });

  it("gives the runners 85 % of the tick, less only by hand", () => {
    expect(tickBudgetOf(undefined, 1000)).toBe(850);
    expect(tickBudgetOf(undefined, 500)).toBe(425);
    expect(tickBudgetOf("850", 500)).toBe(425); // an .env of a one-second tick
    expect(tickBudgetOf("600", 1000)).toBe(600);
  });
});
