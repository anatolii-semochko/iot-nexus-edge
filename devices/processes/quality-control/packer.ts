/**
 * The packer (iot AGENTS_TO_DO.md 2026-11-26, step A7 - the automation waits for a person; the user's item 8): the
 * shop's third worker - between the oven, the packing room, the warehouse and the saw. Free, he takes the most
 * urgent job:
 *  1. the oven's dried batch waiting (the oven's `out`) - he looks into the oven, the parts leave it, he carries
 *     them to the packing room, turns to the shelf, they are on it (`ovenOut` - the oven lets them go);
 *  2. the saw's rack low on a material the machines need (the machining's `sawStock`) - to the warehouse, he looks
 *     at the bar stock, the bars leave it (`barsTaken`), he carries them to the saw, turns to its rack, they are
 *     on it (`barsPut`);
 *  3. a machine's blanks' bin low (the machining's metrics) - he cuts at the saw: it cuts only while he stands at
 *     it (the machining reads his plan), `sawBatch` cuts at most at a time;
 *  4. a dried batch on the shelf - he checks its coating at the table (the gauge, QC's `inspectMin`) and packs its
 *     passed parts (`packS` a pack of `perPack`) - the packs pile up in the room;
 *  5. `carryPacks` packs piled - he carries them to the warehouse (the forklift ships them from there).
 * Each handover - the template of lib/person.ts (a look, a turn). His places (the floor's metres; the 3D scene's
 * points at the figures' scale 0.4) and the ways through the doors - the config's `packer` (the defaults below -
 * the demo shop); he stands in the middle of a room, turned to what he works with.
 */
import { Script, dueEffects, newPerson, prunePlan, type Person, type PersonSpec } from "../../lib/person.ts";

export interface PackerSpec extends PersonSpec {
  perPack: number; // parts in a pack
  packS: number; // a pack made
  carryPacks: number; // packs carried to the warehouse at a time
  tripM: number; // bar metres carried to the saw at a time
  rackMinM: number; // the saw's rack - brought up under this, per material
  sawLowBlanks: number; // a machine's bin under this - he cuts
  sawBatch: number; // cuts at a time
}

const m = (x: number, y: number): [number, number] => [Math.round((x / 0.4) * 100) / 100, Math.round((y / 0.4) * 100) / 100];

export const PACKER: PackerSpec = {
  speedKmh: 4,
  places: {
    oven: m(4.15, 1.95),
    doorOven: m(4.8, 2.07),
    pack: m(5.9, 2.05),
    doorStore: m(6.5, 0.5),
    store: m(4.0, -1.1),
    doorSaw: m(2.6, -1.05),
    saw: m(0.43, -1.04),
  },
  links: [
    ["oven", "doorOven"],
    ["doorOven", "pack"],
    ["pack", "doorStore"],
    ["doorStore", "store"],
    ["store", "doorSaw"],
    ["doorSaw", "saw"],
  ],
  lookS: 1,
  turnS: 1,
  perPack: 10,
  packS: 4,
  carryPacks: 4,
  tripM: 12,
  rackMinM: 4,
  sawLowBlanks: 4,
  sawBatch: 6,
};

export type PackerEffect =
  | { kind: "ovenOut"; id: string }
  | { kind: "shelf"; id: string }
  | { kind: "inspected"; id: string }
  | { kind: "packed"; id: string; parts: number; packs: number }
  | { kind: "packsTaken"; packs: number; parts: number }
  | { kind: "stored"; packs: number; parts: number }
  | { kind: "barsTaken"; key: string; m: number }
  | { kind: "barsPut"; key: string; m: number };

export type Packer = Person<PackerEffect>;

export const newPacker = (): Packer => newPerson("pack", "table");

/** What he sees of the others: the oven's dried batches waiting, the machines' bins (their material), the saw's
 * rack and the warehouse's bar stock (m by material), a cut's time (s). */
export interface PackerView {
  ovenOut: string[];
  machines: { blanks: number; material: string | null; state: string }[];
  sawStock: Record<string, number>;
  stock: Record<string, number>;
  cutS: number;
  bufferMax: number;
}

/** His own: the shelf's batches (dried, to check), the parts checked and passed (to pack), the packs piled. */
export interface PackerState {
  shelf: { id: string; coatingUm: number }[];
  packs: { packs: number; parts: number };
}

/** The next job planned from `now` (free - his script done); `passedOf(id)` - a batch's passed parts (its
 * inspection's). */
export function planPacker(spec: PackerSpec, p: Packer, st: PackerState, v: PackerView, now: number, inspectS: number, passedOf: (id: string) => number) {
  prunePlan(p, now);
  if (p.until > now || p.effects.length) return;
  const s = new Script<PackerEffect>(spec, p, now);
  // 1. the oven's dried batch
  const out = v.ovenOut[0];
  if (out) {
    s.walk("oven").stay(spec.lookS, "oven").effect({ kind: "ovenOut", id: out });
    s.carry = "parts";
    s.walk("pack").stay(spec.turnS, "shelf");
    s.carry = null;
    s.effect({ kind: "shelf", id: out });
    return;
  }
  // 2. the saw's rack low on a material the machines need (the warehouse has it)
  const need = [...new Set(v.machines.filter((x) => x.material && x.state !== "off").map((x) => x.material!))]
    .filter((k) => (v.sawStock[k] ?? 0) < spec.rackMinM && (v.stock[k] ?? 0) > 0)
    .sort((a, z) => (v.sawStock[a] ?? 0) - (v.sawStock[z] ?? 0))[0];
  if (need) {
    const take = Math.min(spec.tripM, v.stock[need] ?? 0);
    s.walk("store").stay(spec.lookS, "bars").effect({ kind: "barsTaken", key: need, m: take });
    s.carry = "bars";
    s.walk("saw").stay(spec.turnS, "bars");
    s.carry = null;
    s.effect({ kind: "barsPut", key: need, m: take });
    return;
  }
  // 3. a machine's bin low - he cuts (the saw cuts while he stands at it)
  const low = v.machines.filter((x) => x.material && x.state !== "off" && x.blanks < spec.sawLowBlanks && (v.sawStock[x.material] ?? 0) > 0);
  if (low.length) {
    const cuts = Math.min(spec.sawBatch, low.reduce((a, x) => a + (v.bufferMax - x.blanks), 0));
    // a second over - the last cut ends while he is there (the saw starts on its next step)
    s.walk("saw").stay(Math.max(1, cuts) * v.cutS + 1, "saw");
    return;
  }
  // 4. a dried batch on the shelf - checked at the table, its passed parts packed
  const batch = st.shelf[0];
  if (batch) {
    s.walk("pack").stay(spec.lookS, "shelf").stay(inspectS, "table").effect({ kind: "inspected", id: batch.id });
    const parts = passedOf(batch.id);
    const packs = Math.ceil(parts / spec.perPack);
    s.stay(packs * spec.packS, "packs").effect({ kind: "packed", id: batch.id, parts, packs });
    return;
  }
  // 5. the packs piled - to the warehouse
  if (st.packs.packs >= spec.carryPacks) {
    const packs = spec.carryPacks;
    const parts = Math.round((st.packs.parts * packs) / st.packs.packs);
    s.walk("pack").stay(spec.lookS, "packs").effect({ kind: "packsTaken", packs, parts });
    s.carry = "packs";
    s.walk("store").stay(spec.turnS, "packs");
    s.carry = null;
    s.effect({ kind: "stored", packs, parts });
    return;
  }
  // nothing to do - back to the packing room's middle
  if (p.at !== "pack") s.walk("pack").stay(0.5, "table");
}

/** The effects due by `now` (in time order). */
export const packerDue = (p: Packer, now: number) => dueEffects(p, now);

/** He stands at the saw now (it cuts) - by his plan (the machining reads it from the QC's metrics). */
export const atSaw = (plan: { t0: number; t1: number; to: string; from: string; face: string | null }[], now: number) =>
  plan.some((x) => x.t0 <= now && now < x.t1 && x.from === "saw" && x.to === "saw" && x.face === "saw");
