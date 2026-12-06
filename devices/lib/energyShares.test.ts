import { describe, expect, it } from "vitest";
import { selfSufficiencyPct } from "./energyShares.ts";

describe("selfSufficiencyPct", () => {
  it("counts the own generation used on the site, not the import", () => {
    // a day of grid charging: the import exceeds the consumption
    const d = { loadKwh: 1861, pvKwh: 97, windKwh: 0, exportKwh: 0, curtailedKwh: 0 };
    expect(selfSufficiencyPct(d)).toBeCloseTo(5.21, 1);
  });
  it("leaves out the exported and the curtailed energy", () => {
    expect(selfSufficiencyPct({ loadKwh: 100, pvKwh: 80, windKwh: 20, exportKwh: 30, curtailedKwh: 10 })).toBe(60);
  });
  it("caps at 100 % and has no value without consumption", () => {
    expect(selfSufficiencyPct({ loadKwh: 10, pvKwh: 50, windKwh: 0, exportKwh: 0, curtailedKwh: 0 })).toBe(100);
    expect(selfSufficiencyPct({ loadKwh: 0, pvKwh: 5, windKwh: 0, exportKwh: 0, curtailedKwh: 0 })).toBeNull();
  });
});
