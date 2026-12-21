import { describe, expect, it } from "vitest";

import { unitOf } from "./busUnits.js";

describe("an emulated bus's addresses", () => {
  it("takes a device's Modbus unit id or CANopen node id", () => {
    expect(unitOf({ type: "modbus", unitId: "7" })).toBe(7);
    expect(unitOf({ type: "modbus" })).toBe(1); // Modbus's default unit id
    expect(unitOf({ type: "canopen", nodeId: "5" })).toBe(5);
    expect(unitOf({ type: "can", canId: "0x301" })).toBeNull();
    expect(unitOf(undefined)).toBeNull();
  });
});
