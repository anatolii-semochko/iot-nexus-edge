import { describe, expect, it } from "vitest";
import { PACKER, atSaw, newPacker, packerDue, planPacker, type PackerState, type PackerView } from "./packer.ts";

const view = (v: Partial<PackerView> = {}): PackerView => ({
  ovenOut: [],
  machines: [{ blanks: 10, material: "6061", state: "run" }],
  sawStock: { "6061": 10 },
  stock: { "6061": 50 },
  cutS: 4,
  bufferMax: 12,
  ...v,
});
const own = (): PackerState => ({ shelf: [], packs: { packs: 0, parts: 0 } });

describe("the packer", () => {
  it("the oven's dried batch first: through the door, out of the oven, onto the shelf", () => {
    const p = newPacker();
    planPacker(PACKER, p, own(), view({ ovenOut: ["L-0001"] }), 0, 30, () => 40);
    // the way goes through the doors
    expect(p.plan.filter((x) => x.from !== x.to).map((x) => x.to)).toEqual(["doorOven", "oven", "doorOven", "pack"]);
    const due = packerDue(p, p.until).map((e) => e.effect.kind);
    expect(due).toEqual(["ovenOut", "shelf"]);
  });

  it("the saw's rack low - bars from the warehouse; a bin low - he cuts at the saw", () => {
    const p = newPacker();
    planPacker(PACKER, p, own(), view({ sawStock: { "6061": 1 } }), 0, 30, () => 40);
    expect(packerDue(p, p.until).map((e) => e.effect.kind)).toEqual(["barsTaken", "barsPut"]);
    const q = newPacker();
    planPacker(PACKER, q, own(), view({ machines: [{ blanks: 1, material: "6061", state: "run" }] }), 0, 30, () => 40);
    const at = q.plan.find((x) => x.face === "saw")!;
    expect(atSaw(q.plan, (at.t0 + at.t1) / 2)).toBe(true);
    expect(atSaw(q.plan, at.t1 + 1)).toBe(false);
  });

  it("a batch on the shelf - checked and packed; the packs piled - to the warehouse", () => {
    const p = newPacker();
    const st = own();
    st.shelf.push({ id: "L-0002", coatingUm: 20 });
    planPacker(PACKER, p, st, view(), 0, 30, () => 38);
    const packed = packerDue(p, p.until).find((e) => e.effect.kind === "packed")!.effect;
    expect(packed).toEqual({ kind: "packed", id: "L-0002", parts: 38, packs: 4 });
    const q = newPacker();
    planPacker(PACKER, q, { shelf: [], packs: { packs: 4, parts: 38 } }, view(), 0, 30, () => 38);
    expect(packerDue(q, q.until).map((e) => e.effect.kind)).toEqual(["packsTaken", "stored"]);
  });
});
