import { describe, expect, it } from "vitest";

import { reachedByModel, unitOf } from "./busUnits.js";

describe("an emulated bus's addresses", () => {
  it("takes a device's Modbus unit id or CANopen node id", () => {
    expect(unitOf({ type: "modbus", unitId: "7" })).toBe(7);
    expect(unitOf({ type: "modbus" })).toBe(1); // Modbus's default unit id
    expect(unitOf({ type: "canopen", nodeId: "5" })).toBe(5);
    expect(unitOf({ type: "can", canId: "0x301" })).toBeNull();
    expect(
      unitOf({ type: "mqtt", node: "ai-camera-01", device: "image-caster" }),
    ).toBe("ai-camera-01");
    expect(unitOf(undefined)).toBeNull();
  });

  it("lets the model reach a node through one emulated line", () => {
    const emulated = new Set(["probe-io"]);
    expect(reachedByModel([], emulated)).toBe(true); // no physical devices
    expect(reachedByModel(["oven-plc-temp", "probe-io"], emulated)).toBe(true); // hardware in the loop
    expect(reachedByModel(["oven-plc-temp"], emulated)).toBe(false); // all real
  });
});
