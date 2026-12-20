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

  it("cuts a long reason and forgets a removed device", () => {
    noteRead(2, "x".repeat(1000));
    expect(readErrorOf(2)?.message.length).toBe(300);
    forgetDevice(2);
    expect(readErrorOf(2)).toBeNull();
  });
});
