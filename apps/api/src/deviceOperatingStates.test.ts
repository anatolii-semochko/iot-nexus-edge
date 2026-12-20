import { describe, expect, it } from "vitest";

import { nodeLivenessOf, setOperatingState } from "./deviceOperatingStates.js";

describe("nodeLivenessOf", () => {
  it("draws a node's state from its devices'", () => {
    setOperatingState("n1-a", "UP");
    setOperatingState("n1-b", "UP");
    expect(nodeLivenessOf(["n1-a", "n1-b"])).toEqual({ level: "ok", down: 0, total: 2 });
    expect(setOperatingState("n1-a", "DOWN")).toBe(true);
    expect(setOperatingState("n1-a", "DOWN")).toBe(false);
    expect(nodeLivenessOf(["n1-a", "n1-b"])).toEqual({ level: "warning", down: 1, total: 2 });
    setOperatingState("n1-b", "DOWN");
    expect(nodeLivenessOf(["n1-a", "n1-b"])).toEqual({ level: "error", down: 2, total: 2 });
  });

  it("is ok with nothing to judge", () => {
    expect(nodeLivenessOf([])).toEqual({ level: "ok", down: 0, total: 0 });
    expect(nodeLivenessOf(["never-seen"])).toEqual({ level: "ok", down: 0, total: 0 });
  });
});
