import { describe, expect, it, vi } from "vitest";

// the module's own I/O is not used here - the function takes its dependencies
vi.mock("./db.js", () => ({ pool: {} }));
vi.mock("./config.js", () => ({ config: { manualReassertMs: 0 } }));
vi.mock("./dualDevicesModel.js", () => ({ getState: vi.fn() }));
vi.mock("./edgex.js", () => ({ writeValue: vi.fn() }));
vi.mock("./logger.js", () => ({ logger: {} }));
vi.mock("./routes/devices.js", () => ({ checkForbidden: vi.fn(), findDevice: vi.fn() }));

import type { DeviceState } from "./dualDevicesModel.js";
import { reassertManual, type ReassertDeps } from "./manualReassert.js";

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
    allowed: async () => true,
    write: async (_name, _resource, value) => void written.push(value),
    ...over,
  };
  return { deps, written };
}

describe("reassertManual", () => {
  it("writes the manual value again", async () => {
    const { deps, written } = setup([manual(true)]);
    expect(await reassertManual(device, deps)).toBe("written");
    expect(written).toEqual([true]);
  });

  it("holds off / zero as well", async () => {
    const { deps, written } = setup([manual(0)]);
    expect(await reassertManual(device, deps)).toBe("written");
    expect(written).toEqual([0]);
  });

  it("leaves a device in AUTO to its process", async () => {
    const { deps, written } = setup([auto(true)]);
    expect(await reassertManual(device, deps)).toBe("not-manual");
    expect(written).toEqual([]);
  });

  it("doesn't write to a device that is down", async () => {
    const { deps, written } = setup([manual(true)], { operatingState: () => "DOWN" });
    expect(await reassertManual(device, deps)).toBe("down");
    expect(written).toEqual([]);
  });

  it("doesn't write a value that became forbidden", async () => {
    const { deps, written } = setup([manual(true)], { allowed: async () => false });
    expect(await reassertManual(device, deps)).toBe("forbidden");
    expect(written).toEqual([]);
  });

  it("released before the write - nothing written", async () => {
    const { deps, written } = setup([manual(true), auto(false)]);
    expect(await reassertManual(device, deps)).toBe("not-manual");
    expect(written).toEqual([]);
  });

  it("released during the write - the AUTO value goes last", async () => {
    const { deps, written } = setup([manual(true), manual(true), auto(false)]);
    expect(await reassertManual(device, deps)).toBe("written");
    expect(written).toEqual([true, false]);
  });

  it("changed during the write - the new manual value goes last", async () => {
    const { deps, written } = setup([manual(10), manual(10), manual(20)]);
    expect(await reassertManual(device, deps)).toBe("written");
    expect(written).toEqual([10, 20]);
  });
});
