import { describe, expect, it } from "vitest";

import { bridge, newGaps, type NodeSamples, type SampleState } from "./nodeSampleGaps.js";

const t = (s: number) => new Date(s * 1000).toISOString();
const p = (bootId: number, seq: number, s: number) => ({ bootId, seq, at: t(s) });
const gap = (id: number, missed: number) => ({ id, kind: "gap" as const, from: t(id), to: t(id + 1), missed });
const node = (first: NodeSamples["first"], last: NodeSamples["last"], gaps: NodeSamples["gaps"] = []): NodeSamples => ({ devices: ["d"], first, last, gaps });
const kept = (session: string, gapId: number, bootId: number, seq: number, s: number): SampleState => ({ session, gapId, ...p(bootId, seq, s) });

describe("node sample gaps", () => {
  it("the first look - only what the device-service saw itself", () => {
    const r = newGaps(undefined, "a", node(p(1, 10, 1), p(1, 20, 9), [gap(1, 3)]));
    expect(r.gaps).toEqual([{ kind: "gap", from: t(1), to: t(2), missed: 3 }]);
    expect(r.state).toEqual(kept("a", 1, 1, 20, 9));
  });

  it("the same run - each break once", () => {
    const r = newGaps(kept("a", 1, 1, 20, 9), "a", node(p(1, 10, 1), p(1, 40, 20), [gap(1, 3), gap(2, 5)]));
    expect(r.gaps.map((g) => g.missed)).toEqual([5]);
    expect(newGaps(r.state, "a", node(p(1, 10, 1), p(1, 41, 21), [gap(1, 3), gap(2, 5)])).gaps).toEqual([]);
  });

  it("the device-service restarted - what the node sampled meanwhile", () => {
    const r = newGaps(kept("a", 7, 1, 20, 9), "b", node(p(1, 31, 30), p(1, 35, 40), [gap(1, 2)]));
    expect(r.gaps).toEqual([
      { kind: "gap", from: t(9), to: t(30), missed: 10 },
      { kind: "gap", from: t(1), to: t(2), missed: 2 },
    ]);
    expect(r.state.gapId).toBe(1);
  });

  it("nothing missed, a restart above the last number, the counter's wrap", () => {
    expect(bridge(p(1, 20, 1), p(1, 21, 2))).toBeNull();
    expect(bridge(p(1, 20, 1), p(2, 50, 2))).toMatchObject({ kind: "restart", missed: 49 });
    expect(bridge(p(1, 0xffffffff, 1), p(1, 1, 2))).toMatchObject({ kind: "gap", missed: 1 });
  });
});
