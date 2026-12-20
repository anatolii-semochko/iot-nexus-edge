import { describe, expect, it } from "vitest";

import { forgetDevice, noteRead, readErrorOf } from "./deviceReadErrors.js";

describe("deviceReadErrors", () => {
  it("sets on a failure, reports a change only when the reason changes, clears on a good read", () => {
    expect(readErrorOf(1)).toBeNull();
    expect(noteRead(1, new Error("timeout"))).toBe(true);
    expect(readErrorOf(1)?.message).toBe("timeout");
    expect(noteRead(1, new Error("timeout"))).toBe(false);
    expect(noteRead(1, new Error("connection refused"))).toBe(true);
    expect(noteRead(1, null)).toBe(true);
    expect(readErrorOf(1)).toBeNull();
    expect(noteRead(1, null)).toBe(false);
  });

  it("keeps the reason a device went DOWN for when the SDK then refuses it as DOWN", () => {
    noteRead(3, new Error("dial tcp 172.24.0.1:15020: connect: connection refused"));
    expect(noteRead(3, new Error("device standalone-x OperatingState is DOWN"))).toBe(false);
    expect(readErrorOf(3)?.message).toBe("dial tcp 172.24.0.1:15020: connect: connection refused");
    forgetDevice(3);
  });

  it("cuts a long reason and forgets a removed device", () => {
    noteRead(2, "x".repeat(1000));
    expect(readErrorOf(2)?.message.length).toBe(300);
    forgetDevice(2);
    expect(readErrorOf(2)).toBeNull();
  });
});
