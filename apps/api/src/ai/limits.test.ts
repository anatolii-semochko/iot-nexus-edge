import { describe, expect, it } from "vitest";
import { type AiLimits, limitFields, limitsBroken, limitsProblem, type SchemaNode } from "./limits.js";

const schema: SchemaNode = {
  properties: {
    heater: {
      type: "object",
      properties: {
        onBelow: { type: "number", minimum: 0, maximum: 40, default: 24.8 },
        offAbove: { type: "number", minimum: 0, maximum: 40, default: 25.2 },
        stopOnNoFlow: { type: "boolean", default: true },
      },
    },
    safety: { type: "object", properties: { phMin: { type: ["number", "null"], minimum: 4, maximum: 9, default: 6 } } },
    channels: { type: "array", items: { type: "object", properties: { id: { type: "string" }, dailyMl: { type: "number", minimum: 0, maximum: 1000, default: 0 } } } },
  },
};
const fields = limitFields(schema);
const limits: AiLimits = {
  "heater.onBelow": { min: 24, max: 30, step: 1 },
  "heater.offAbove": { max: 30 },
  "heater.stopOnNoFlow": { locked: true },
  "safety.phMin": { min: 6 },
  "channels[].dailyMl": { max: 20, step: 2 },
};
const current = { heater: { onBelow: 25.1, offAbove: 26, stopOnNoFlow: true }, channels: [{ id: "a", dailyMl: 5 }, { id: "b", dailyMl: 50 }] };
const broken = (sections: Record<string, unknown>) => limitsBroken(limits, schema, current, sections);

describe("the AI's limits", () => {
  it("lists the fields with the package's range, lists walked into", () => {
    expect(fields.map((f) => f.path)).toEqual(["heater.onBelow", "heater.offAbove", "heater.stopOnNoFlow", "safety.phMin", "channels[].id", "channels[].dailyMl"]);
    expect(fields[0]).toMatchObject({ type: "number", min: 0, max: 40, default: 24.8 });
  });
  it("lets a change within the range and the step through", () => {
    expect(broken({ heater: { onBelow: 26.1, offAbove: 26.5, stopOnNoFlow: true } })).toEqual([]);
    expect(limitsBroken({}, schema, current, { heater: { onBelow: 0 } })).toEqual([]);
  });
  it("stops the range, the step and a locked field", () => {
    expect(broken({ heater: { onBelow: 38, offAbove: 39, stopOnNoFlow: false } })).toHaveLength(4);
    expect(broken({ heater: { onBelow: 26.2, offAbove: 26, stopOnNoFlow: true } })[0]).toContain("step");
  });
  it("reads a field left out as its default - no way round", () => {
    // offAbove: the default 25.2 is within; stopOnNoFlow's default is what it is now
    expect(broken({ heater: { onBelow: 25.1 } })).toEqual([]);
    expect(limitsBroken({ "heater.onBelow": { min: 25 } }, schema, current, { heater: {} })[0]).toContain("24.8");
    expect(limitsBroken({ "heater.stopOnNoFlow": { locked: true } }, schema, { heater: { stopOnNoFlow: false } }, { heater: {} })).toHaveLength(1);
  });
  it("doesn't let a limited number become nothing", () => {
    expect(broken({ safety: { phMin: null } })).toHaveLength(1);
    expect(broken({ safety: null })).toHaveLength(1);
  });
  it("compares a list's elements by id: a reorder is no change, one outside the range stays", () => {
    expect(broken({ channels: [{ id: "b", dailyMl: 50 }, { id: "a", dailyMl: 7 }] })).toEqual([]);
    expect(broken({ channels: [{ id: "a", dailyMl: 5 }] })).toEqual([]);
    expect(broken({ channels: [{ id: "a", dailyMl: 9 }, { id: "b", dailyMl: 51 }] })).toHaveLength(2);
    expect(broken({ channels: [...current.channels, { id: "c", dailyMl: 21 }] })).toHaveLength(1);
    expect(broken({ channels: [{ id: "a", dailyMl: 30 }, { id: "a", dailyMl: 5 }, current.channels[1]] }).length).toBeGreaterThan(0);
  });
  it("refuses limits that make no sense", () => {
    expect(limitsProblem(limits, fields)).toBeNull();
    for (const bad of [null, [], { nope: { min: 1 } }, { "heater.onBelow": {} }, { "heater.onBelow": { min: 5, max: 4 } }, { "heater.onBelow": { max: 41 } }, { "heater.onBelow": { step: 0 } }, { "heater.onBelow": { min: "1" } }, { "heater.stopOnNoFlow": { min: 1 } }, { "heater.onBelow": { locked: true, min: 1 } }, { "heater.onBelow": { locked: false } }])
      expect(limitsProblem(bad, fields), JSON.stringify(bad)).not.toBeNull();
  });
});
