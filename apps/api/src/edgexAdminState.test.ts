import { describe, expect, it } from "vitest";

import { adminStateChanges } from "./edgexAdminState.js";

describe("EdgeX registrations by use", () => {
  it("locks the unused, unlocks the used again, leaves the rest", () => {
    const devices = [
      { name: "light-co-main-0", adminState: "UNLOCKED" }, // used
      { name: "light-can-main-0", adminState: "UNLOCKED" }, // left over - lock
      { name: "light-sim", adminState: "LOCKED" }, // unused, already locked
      { name: "meter-emu", adminState: "LOCKED" }, // used again - unlock
    ];
    expect(
      adminStateChanges(devices, new Set(["light-co-main-0", "meter-emu"])),
    ).toEqual({
      lock: ["light-can-main-0"],
      unlock: ["meter-emu"],
    });
  });
});
