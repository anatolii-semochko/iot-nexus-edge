import { beforeEach, describe, expect, it } from "vitest";

import {
  loginAllowed,
  loginFailed,
  loginSucceeded,
  resetLoginGuard,
} from "./loginGuard.js";

describe("loginGuard", () => {
  beforeEach(() => resetLoginGuard());

  it("refuses a username after its failures, till the window passes", () => {
    const t = 1_000_000;
    for (let k = 0; k < 5; k++) {
      expect(loginAllowed("anna", t + k).ok).toBe(true);
      loginFailed("anna", t + k);
    }
    const no = loginAllowed("anna", t + 10);
    expect(no.ok).toBe(false);
    // another username is not affected
    expect(loginAllowed("bob", t + 10).ok).toBe(true);
    // 15 minutes after the last failure - allowed again
    expect(loginAllowed("anna", t + 4 + 15 * 60_000).ok).toBe(true);
  });

  it("forgets the failures after a successful sign-in", () => {
    for (let k = 0; k < 4; k++) loginFailed("anna", 1000 + k);
    loginSucceeded("anna");
    for (let k = 0; k < 4; k++) loginFailed("anna", 2000 + k);
    expect(loginAllowed("anna", 3000).ok).toBe(true);
  });

  it("refuses everyone for a minute after a mass of failures", () => {
    for (let k = 0; k < 30; k++) loginFailed(`user${k}`, 5000 + k);
    expect(loginAllowed("someone", 5100).ok).toBe(false);
    expect(loginAllowed("someone", 5100 + 61_000).ok).toBe(true);
  });
});
