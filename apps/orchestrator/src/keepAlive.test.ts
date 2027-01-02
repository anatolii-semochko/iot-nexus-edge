import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { repeatUntilNextTurn } from "./keepAlive.js";

describe("repeatUntilNextTurn", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("sends once a turn when the tick is short enough", async () => {
    const send = vi.fn(async () => undefined);
    await repeatUntilNextTurn("a", 1000, send, 1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps the pace between the turns of a long tick", async () => {
    const at: number[] = [];
    const send = async () => void at.push(Date.now());
    for (let turn = 0; turn < 3; turn++) {
      await repeatUntilNextTurn("b", 1000, send, 5000);
      await vi.advanceTimersByTimeAsync(5000);
    }
    const gaps = at.slice(1).map((t, i) => t - at[i]);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(1000);
  });

  it("falls silent two ticks after the last turn", async () => {
    const send = vi.fn(async () => undefined);
    await repeatUntilNextTurn("c", 1000, send, 5000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(11);
  });

  it("passes on the turn's own error, reports a repeat's", async () => {
    const onError = vi.fn();
    const send = async () => Promise.reject(new Error("down"));
    await expect(repeatUntilNextTurn("d", 1000, send, 2000, onError)).rejects.toThrow("down");
    await vi.advanceTimersByTimeAsync(1000);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
