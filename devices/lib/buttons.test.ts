import { describe, expect, it, vi } from "vitest";
import { isStopped, newButtons, press, pressCommands, resetStale } from "./buttons.ts";

describe("the units' action panels", () => {
  it("stops with red, goes on with green, keeps the latest presses", () => {
    const b = newButtons();
    press(b, "cnc1", "stop", 1000, "person");
    press(b, "cnc1", "stop", 2000, "person");
    expect(b.stopped.cnc1).toBe(1000);
    press(b, "cnc1", "ok", 3000, "person");
    expect(isStopped(b, "cnc1")).toBe(false);
    for (let i = 0; i < 20; i++) press(b, "saw", "ok", 4000 + i);
    expect(b.presses).toHaveLength(12);
  });

  it("keeps a stop through the worker's routine green", () => {
    const b = newButtons();
    press(b, "cnc1", "stop", 1000, "person");
    press(b, "cnc1", "ok", 2000, "worker");
    expect(isStopped(b, "cnc1")).toBe(true);
    press(b, "cnc1", "ok", 3000, "person");
    expect(isStopped(b, "cnc1")).toBe(false);
  });

  it("clears a stop nobody cleared", () => {
    const b = newButtons({ stopped: { oven: 0 } });
    resetStale(b, 60_000, 3);
    expect(isStopped(b, "oven")).toBe(true);
    resetStale(b, 180_000, 3);
    expect(isStopped(b, "oven")).toBe(false);
    expect(b.presses.at(-1)).toMatchObject({ unit: "oven", button: "ok", by: "worker" });
  });

  it("applies a person's press commands, refuses an unknown unit", async () => {
    const b = newButtons();
    const apiClient = { completeCommand: vi.fn(async () => {}) };
    const process = { id: 7, commands: [{ id: 1, action: "press", params: { unit: "saw", button: "stop" } }, { id: 2, action: "press", params: { unit: "x", button: "ok" } }] };
    await pressCommands(apiClient, process, b, ["saw"], 5000);
    expect(b.stopped.saw).toBe(5000);
    expect(apiClient.completeCommand).toHaveBeenNthCalledWith(1, 7, 1, { ok: true });
    expect(apiClient.completeCommand.mock.calls[1][2]).toMatchObject({ ok: false });
  });
});
