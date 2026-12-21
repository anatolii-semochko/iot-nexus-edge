import { describe, expect, it } from "vitest";

import { BusError, checkBus, normalizeLink } from "./busSettings.js";

describe("bus records", () => {
  it("names a link as the device-service does", () => {
    expect(normalizeLink("modbus", "10.0.0.5")).toBe("tcp://10.0.0.5:502");
    expect(normalizeLink("modbus", "tcp://meter.local:1502")).toBe(
      "tcp://meter.local:1502",
    );
    expect(normalizeLink("modbus", "/dev/ttyUSB0")).toBe("rtu:///dev/ttyUSB0");
    expect(normalizeLink("modbus", "rtu:///dev/ttyUSB0")).toBe(
      "rtu:///dev/ttyUSB0",
    );
    expect(normalizeLink("can", " tcp://can-hub:7000 ")).toBe(
      "tcp://can-hub:7000",
    );
    expect(normalizeLink("modbus", "rtuovertcp://device-emulator:5021")).toBe(
      "rtuovertcp://device-emulator:5021",
    );
    expect(() => normalizeLink("modbus", "tcp://x:70000")).toThrow(BusError);
  });

  it("keeps a serial line's settings to rtu links and Modbus", () => {
    const bus = checkBus({
      name: " Line 1 ",
      transport: "modbus",
      link: "/dev/ttyUSB0",
      settings: {
        baud: "19200",
        parity: "e",
        stopBits: 1,
        timeoutMs: 300,
        retries: 0,
        gapMs: "",
      },
    });
    expect(bus).toEqual({
      name: "Line 1",
      transport: "modbus",
      link: "rtu:///dev/ttyUSB0",
      description: null,
      settings: {
        baud: 19200,
        parity: "E",
        stopBits: 1,
        timeoutMs: 300,
        retries: 0,
      },
    });
    expect(() =>
      checkBus({
        name: "a",
        transport: "modbus",
        link: "10.0.0.5",
        settings: { baud: 9600 },
      }),
    ).toThrow(/serial line/);
    expect(() =>
      checkBus({
        name: "a",
        transport: "can",
        link: "can0",
        settings: { timeoutMs: 100 },
      }),
    ).toThrow(/no settings/);
    expect(() =>
      checkBus({
        name: "a",
        transport: "modbus",
        link: "10.0.0.5",
        settings: { timeoutMs: 10 },
      }),
    ).toThrow(/50..60000/);
    expect(() =>
      checkBus({
        name: "a",
        transport: "modbus",
        link: "10.0.0.5",
        settings: { speed: 1 },
      }),
    ).toThrow(/unknown/);
    expect(() =>
      checkBus({ name: "", transport: "modbus", link: "10.0.0.5" }),
    ).toThrow(/name/);
  });
  it("takes an emulator's URL on any bus", () => {
    expect(
      checkBus({
        name: "Grid line",
        transport: "modbus",
        link: "tcp://device-emulator:502",
        settings: { emulator: " http://device-emulator:8090/lines/grid/ " },
      }).settings,
    ).toEqual({ emulator: "http://device-emulator:8090/lines/grid" });
    expect(
      checkBus({
        name: "Shop CAN",
        transport: "can",
        link: "tcp://can-hub:7000",
        settings: { emulator: "http://device-emulator:8090/lines/shop-can" },
      }).settings.emulator,
    ).toBe("http://device-emulator:8090/lines/shop-can");
    for (const emulator of [
      "device-emulator:8090",
      "ftp://x/lines/a",
      "http://u:p@x/lines/a",
      "http://x/lines/a?b=1",
    ])
      expect(() =>
        checkBus({
          name: "a",
          transport: "modbus",
          link: "10.0.0.5",
          settings: { emulator },
        }),
      ).toThrow(BusError);
  });
});
