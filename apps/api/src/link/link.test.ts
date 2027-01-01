import { describe, expect, it } from "vitest";

import { reportProblem, taskDone, withWaiting } from "./rules.js";

const object = { key: "process:1", kind: "aquarium", name: "Lobby", state: "ok", values: [], issues: [], tasks: [], forecasts: [] };
const report = { version: 1, system: { name: "School" }, sentAt: "2026-12-31T12:00:00Z", objects: [object], results: [] };

describe("the link's report", () => {
  it("takes an object without its processes' state", () => expect(reportProblem(report)).toBeNull());
  it("refuses another version, a broken object, no lists", () => {
    expect(reportProblem({ ...report, version: 2 })).toMatch(/version 1/);
    expect(reportProblem({ ...report, objects: [{ ...object, state: "fine" }] })).toMatch(/objects\[0\]/);
    expect(reportProblem({ ...report, objects: [{ ...object, data: {} }] })).toMatch(/objects\[0\]/);
    expect(reportProblem({ version: 1 })).toMatch(/lists/);
    expect(reportProblem(null)).not.toBeNull();
  });
});

describe("settings on their way", () => {
  const data = { nodes: [], processes: [{ id: 5, name: "", kind: "x", node_id: 1, config: { heater: { onBelow: 24 }, uv: 1 }, config_stamps: {}, metrics: {} }] };
  const change = (status: "waiting" | "sent" | "applied" | "refused", onBelow: number, remote_process = 5) => ({ remote_process, operation: "config" as const, status, payload: { sections: { heater: { onBelow } } } });
  it("are shown as set, the latest last; a refused or another process's one isn't", () => {
    expect(withWaiting(data, [change("sent", 25), change("waiting", 26), change("refused", 30), change("waiting", 31, 6)])!.processes[0].config).toEqual({ heater: { onBelow: 26 }, uv: 1 });
    expect(data.processes[0].config.heater.onBelow).toBe(24);
  });
});

describe("a taken work", () => {
  const task = (days: number | null) => ({ id: "co2", title: { text: "" }, detail: { text: "" }, days, zone: null });
  it("is done once it leaves the list or is due much later", () => {
    expect(taskDone(1, undefined)).toBe(true);
    expect(taskDone(1, task(60))).toBe(true);
    expect(taskDone(1, task(0.8))).toBe(false);
    expect(taskDone(null, task(null))).toBe(false);
  });
});
