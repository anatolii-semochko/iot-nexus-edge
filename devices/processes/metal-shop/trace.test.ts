import { describe, expect, it } from "vitest";
import { traceStep } from "./trace.ts";

const t0 = Date.UTC(2026, 10, 29, 8);
const part = () => ({ part: "Housing", material: "6082" });

describe("a batch's trace", () => {
  it("follows a bar through the baths, the oven, QC and the packing", () => {
    let traces = traceStep([], { line: { bars: [{ id: "L-1", bath: "Degrease" }] }, part }, t0, 10);
    traces = traceStep(traces, { line: { bars: [{ id: "L-1", bath: "Anodize" }], rectifier: { on: true, currentA: 120 } }, part }, t0 + 60_000, 10);
    traces = traceStep(traces, { line: { bars: [{ id: "L-1", bath: "Anodize" }], rectifier: { on: true, currentA: 140 } }, part }, t0 + 120_000, 10);
    traces = traceStep(traces, { line: { bars: [], recent: [{ id: "L-1", coatingUm: 15.2, ah: 40, at: t0 + 180_000 }] }, part }, t0 + 180_000, 10);
    traces = traceStep(traces, { oven: { dried: [{ id: "L-1", at: t0 + 300_000 }] }, qc: { shelf: [{ id: "L-1" }], results: [] }, part }, t0 + 300_000, 10);
    traces = traceStep(
      traces,
      { qc: { shelf: [], results: [{ id: "L-1", meanUm: 15, minUm: 13.5, maxUm: 16.4, verdict: "passed", parts: 40, rejected: 1, at: t0 + 400_000 }] }, part },
      t0 + 400_000,
      10,
    );
    const t = traces[0];
    expect(t.part).toBe("Housing");
    expect(t.material).toBe("6082");
    expect(t.baths.map((b) => [b.bath, b.in, b.out])).toEqual([
      ["Degrease", t0, t0 + 60_000],
      ["Anodize", t0 + 60_000, t0 + 180_000],
    ]);
    expect(t.baths[1].aMax).toBe(140);
    expect((t.baths[1].aSum ?? 0) / (t.baths[1].aN ?? 1)).toBe(130);
    expect(t.anodized?.coatingUm).toBe(15.2);
    expect(t.dried).toBe(t0 + 300_000);
    expect(t.qc?.verdict).toBe("passed");
    expect(t.packed).toBe(t0 + 400_000);
  });

  it("keeps the newest", () => {
    let traces = traceStep([], { line: { bars: [{ id: "L-1", bath: "Degrease" }] } }, t0, 1);
    traces = traceStep(traces, { line: { bars: [{ id: "L-2", bath: "Degrease" }] } }, t0 + 1000, 1);
    expect(traces.map((t) => t.id)).toEqual(["L-2"]);
  });
});
