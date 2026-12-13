import { describe, expect, it } from "vitest";
import { eventsBetween, snapshotOf } from "./events.ts";

const now = Date.UTC(2026, 10, 29, 9);

describe("the shop's event log", () => {
  it("the first tick - nothing to compare", () => {
    expect(eventsBetween(null, snapshotOf({}, now), {}, now)).toEqual([]);
  });

  it("names the changes between two ticks", () => {
    const before = snapshotOf(
      {
        mach: { machines: [{ name: "CNC 1", state: "run" }] },
        line: { recent: [{ id: "L-1", coatingUm: 15 }] },
        qc: { today: { packed: 10 }, store: { packs: 2, shipped: 0 }, packer: { plan: [] } },
      },
      now - 5000,
    );
    const x = {
      mach: { machines: [{ name: "CNC 1", state: "wait" }] },
      line: { recent: [{ id: "L-1", coatingUm: 15 }, { id: "L-2", coatingUm: 16.2 }] },
      qc: { today: { packed: 20 }, store: { packs: 2, shipped: 0 }, packer: { plan: [{ t0: now - 1000, t1: now + 9000, from: "pack", to: "store", carry: "packs" }] } },
      maintenance: [{ key: "tool:CNC 1", urgency: "now", what: "{{name}} - change the tool", params: { name: "CNC 1" } }],
    };
    const events = eventsBetween(before, snapshotOf(x, now), x, now);
    expect(events.map((e) => [e.who, e.what])).toEqual([
      ["CNC 1", "waits for the operator"],
      ["Anodizing line", "{{id}} anodized, {{um}} µm"],
      ["Packer", "{{n}} parts packed"],
      ["Packer", "carries the {{carry}} to {{to}}"],
      ["Maintenance", "{{name}} - change the tool"],
    ]);
    expect(events[2].params).toEqual({ n: 10 });
  });
});
