import { describe, expect, it, vi } from "vitest";

// the module's own I/O is not used here - the function takes its dependencies
vi.mock("./db.js", () => ({ pool: {} }));
vi.mock("./config.js", () => ({ config: { manualReassertMs: 0, autoValueFreshMs: 0 } }));
vi.mock("./dualDevicesModel.js", () => ({ getState: vi.fn(), autoAgeMs: vi.fn() }));
vi.mock("./edgex.js", () => ({ writeValue: vi.fn() }));
vi.mock("./logger.js", () => ({ logger: {} }));
vi.mock("./routes/devices.js", () => ({ checkForbidden: vi.fn(), findDevice: vi.fn() }));

import type { DeviceState } from "./dualDevicesModel.js";
import { reassertValue, type ReassertDeps } from "./valueReassert.js";

const device = { id: 7, edgexName: "relay-7", resource: "Relay" };
const manual = (value: unknown): DeviceState => ({ mode: "MANUAL", valueAuto: false, valueManual: value, active: value });
const auto = (value: unknown): DeviceState => ({ mode: "AUTO", valueAuto: value, valueManual: true, active: value });

/** `states` - what each read of the state returns in turn (the last one stays). */
function setup(states: DeviceState[], over: Partial<ReassertDeps> = {}) {
  const written: unknown[] = [];
  let i = 0;
  const deps: ReassertDeps = {
    operatingState: () => "UP",
    state: async () => states[Math.min(i++, states.length - 1)],
    autoFresh: () => true,
    allowed: async () => true,
    write: async (_name, _resource, value) => void written.push(value),
    ...over,
  };
  return { deps, written };
}

describe("reassertValue", () => {
  it("writes the manual value again", async () => {
    const { deps, written } = setup([manual(true)]);
    expect(await reassertValue(device, deps)).toBe("written");
    expect(written).toEqual([true]);
  });

  it("holds off / zero as well", async () => {
    const { deps, written } = setup([manual(0)]);
    expect(await reassertValue(device, deps)).toBe("written");
    expect(written).toEqual([0]);
  });

  it("leaves a device in AUTO to its process", async () => {
    const { deps, written } = setup([auto(true)]);
    expect(await reassertValue(device, deps)).toBe("skipped");
    expect(written).toEqual([]);
  });

  it("doesn't write to a device that is down", async () => {
    const { deps, written } = setup([manual(true)], { operatingState: () => "DOWN" });
    expect(await reassertValue(device, deps)).toBe("down");
    expect(written).toEqual([]);
  });

  it("doesn't write a value that became forbidden", async () => {
    const { deps, written } = setup([manual(true)], { allowed: async () => false });
    expect(await reassertValue(device, deps)).toBe("forbidden");
    expect(written).toEqual([]);
  });

  it("released before the write - nothing written", async () => {
    const { deps, written } = setup([manual(true), auto(false)]);
    expect(await reassertValue(device, deps)).toBe("skipped");
    expect(written).toEqual([]);
  });

  it("released during the write - the AUTO value goes last", async () => {
    const { deps, written } = setup([manual(true), manual(true), auto(false)]);
    expect(await reassertValue(device, deps)).toBe("written");
    expect(written).toEqual([true, false]);
  });

  it("changed during the write - the new manual value goes last", async () => {
    const { deps, written } = setup([manual(10), manual(10), manual(20)]);
    expect(await reassertValue(device, deps)).toBe("written");
    expect(written).toEqual([10, 20]);
  });

  it("the device is back - a process's AUTO value at once", async () => {
    const { deps, written } = setup([auto(true)]);
    expect(await reassertValue(device, deps, { auto: true })).toBe("written");
    expect(written).toEqual([true]);
  });

  it("released while the device was away - the first write is the AUTO value, never the old override", async () => {
    const { deps, written } = setup([auto(false)]);
    expect(await reassertValue(device, deps, { auto: true })).toBe("written");
    expect(written).toEqual([false]);
  });

  it("an AUTO value its process no longer writes stays unwritten", async () => {
    const { deps, written } = setup([auto(true)], { autoFresh: () => false });
    expect(await reassertValue(device, deps, { auto: true })).toBe("skipped");
    expect(written).toEqual([]);
  });

  it("a manual value goes without a running process", async () => {
    const { deps, written } = setup([manual(true)], { autoFresh: () => false });
    expect(await reassertValue(device, deps, { auto: true })).toBe("written");
    expect(written).toEqual([true]);
  });
});
