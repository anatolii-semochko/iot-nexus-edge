import { describe, expect, it } from "vitest";
import { MAINTENANCE, maintenanceTasks } from "./maintenance.ts";

const now = Date.UTC(2026, 10, 28, 12);

describe("the shop's maintenance list", () => {
  it("orders the tasks: now first, then soon by their time, then planned", () => {
    const tasks = maintenanceTasks(
      MAINTENANCE,
      {
        mach: {
          machines: [
            { name: "CNC 1", state: "run", toolLeftMin: 90 },
            { name: "CNC 2", state: "alarm", toolLeftMin: 0 },
          ],
          stock: [
            { key: "al", name: "AlMg3", stockM: 30, minM: 40 },
            { key: "st", name: "Steel", stockM: 200, minM: 40 },
          ],
        },
        chem: {
          tanks: [{ key: "acid", name: "Sulphuric acid", levelPct: 60, daysLeft: 12, state: "ok" }],
          wastewater: { dpBar: 2.6, dpLimitBar: 3 },
        },
        line: { baths: [{ name: "Etch", levelPct: 80 }, { name: "Seal", levelPct: 95 }] },
        util: { di: { uScm: 4, limit: 10, regenLeftMin: 0 } },
      },
      now,
    );
    expect(tasks.map((t) => [t.key, t.urgency])).toEqual([
      ["tool:CNC 2", "now"],
      ["stock:al", "now"],
      ["bath:Etch", "now"],
      ["tool:CNC 1", "soon"],
      ["press:cloth", "soon"],
      ["tank:acid", "planned"],
    ]);
    expect(tasks.find((t) => t.key === "tool:CNC 1")?.dueAt).toBe(now + 90 * 60_000);
  });

  it("nothing known - no tasks", () => {
    expect(maintenanceTasks(MAINTENANCE, {}, now)).toEqual([]);
  });
});
