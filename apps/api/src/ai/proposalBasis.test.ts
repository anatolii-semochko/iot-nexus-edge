import { describe, expect, it } from "vitest";

import { changesSince, defaultTolerance, type ProposalBasis } from "./proposalBasis.js";

const basis = (value: unknown, tolerance: number | null = null, process: ProposalBasis["process"] = { status: "on", alarms: [] }): ProposalBasis => ({
  process,
  readings: [{ deviceId: 5, metric: null, name: "Temperature", value, tolerance }],
});

const alarm = (key: string, text = key) => ({ key, text });

describe("changesSince", () => {
  it("nothing moved - nothing to say", () => {
    expect(changesSince(basis(25.1, 0.5), basis(25.4))).toEqual([]);
  });

  it("a reading past its tolerance", () => {
    expect(changesSince(basis(25.1, 0.5), basis(27.3))).toEqual([{ what: "reading", name: "Temperature", before: 25.1, now: 27.3 }]);
  });

  it("exactly the tolerance still holds", () => {
    expect(changesSince(basis(1, 0.1), basis(1.1))).toEqual([]);
  });

  it("a reading that is gone is a change", () => {
    expect(changesSince(basis(25.1, 0.5), basis(null))).toHaveLength(1);
  });

  it("a switch - by equality", () => {
    expect(changesSince(basis(false), basis(true))).toHaveLength(1);
    expect(changesSince(basis(false), basis(false))).toEqual([]);
  });

  it("the process switched off, a new alarm, an alarm gone", () => {
    const then = { status: "on", alarms: [alarm("low flow")] };
    const now = { status: "off", alarms: [alarm("overheat")] };
    expect(changesSince(basis(1, 1, then), basis(1, null, now)).map((c) => [c.what, c.name, c.now])).toEqual([
      ["status", "status", "off"],
      ["alarm", "overheat", true],
      ["alarm", "low flow", false],
    ]);
  });

  it("the same alarm with another value in its text is no change", () => {
    const then = { status: "on", alarms: [alarm("storage", "CO2 storage 5.1 bar")] };
    const now = { status: "on", alarms: [alarm("storage", "CO2 storage 5.0 bar")] };
    expect(changesSince(basis(1, 1, then), basis(1, null, now))).toEqual([]);
  });

  it("a proposal without a basis (made before) isn't checked", () => {
    expect(changesSince(null, basis(1))).toEqual([]);
  });

  it("the default tolerance - a share of the number, none for the rest", () => {
    expect(defaultTolerance(-200, 5)).toBe(10);
    expect(defaultTolerance(true, 5)).toBeNull();
  });
});
