/**
 * The batches' traceability (iot AGENTS_TO_DO.md 2026-11-29, item 6.2 - material, baths (time, current), the
 * coating at QC, the pallet; the base of a quality certificate): pure - each tick the shop's process adds what it
 * sees of each bar in the others' metrics to its trace, so no process keeps a history of its own:
 *  - the part and its material (the machine making it as the bar was hung - the shop's `partOf`);
 *  - each bath it went through: in, out (the ticks it was seen there), the rectifier's current in the anodize one
 *    (its mean and its peak);
 *  - anodized: the coating estimated, the charge (the line's recent bars);
 *  - dried (the oven's dried batches);
 *  - QC: the coating measured (mean, min, max), the verdict, the parts rejected (QC's results);
 *  - packed: the moment its parts left QC's shelf (its result there and it no longer on the shelf).
 */

export interface BathPass {
  bath: string;
  in: number;
  out: number | null;
  // the rectifier's current while in the anodize bath: its sum and samples (the mean), its peak
  aSum?: number;
  aN?: number;
  aMax?: number;
}

export interface Trace {
  id: string;
  part: string | null;
  material: string | null;
  hungAt: number;
  baths: BathPass[];
  anodized: { at: number; coatingUm: number; ah: number } | null;
  dried: number | null;
  qc: { at: number; meanUm: number; minUm: number; maxUm: number; verdict: string; parts: number; rejected: number } | null;
  packed: number | null;
}

export interface TraceInput {
  line?: any; // anodizing-line's metrics
  oven?: any; // drying-oven's metrics
  qc?: any; // quality-control's metrics
  part?: (id: string) => { part: string | null; material: string | null };
}

/** The traces after this tick (`kept` - how many, the newest last). */
export function traceStep(traces: Trace[], x: TraceInput, now: number, kept: number): Trace[] {
  const byId = new Map(traces.map((t) => [t.id, t]));
  const get = (id: string) => {
    let t = byId.get(id);
    if (!t) {
      const p = x.part?.(id) ?? { part: null, material: null };
      t = { id, part: p.part, material: p.material, hungAt: now, baths: [], anodized: null, dried: null, qc: null, packed: null };
      byId.set(id, t);
    }
    return t;
  };
  const rect = x.line?.rectifier;
  for (const b of x.line?.bars ?? []) {
    if (!b?.id || b.id === "L-next") continue;
    const t = get(b.id);
    const last = t.baths[t.baths.length - 1];
    if (b.bath) {
      if (!last || last.bath !== b.bath || last.out !== null) {
        if (last && last.out === null) last.out = now;
        t.baths.push({ bath: b.bath, in: now, out: null });
      }
      const cur = t.baths[t.baths.length - 1];
      if (rect?.on && /anodi[sz]e/i.test(b.bath)) {
        const a = Number(rect.currentA) || 0;
        cur.aSum = (cur.aSum ?? 0) + a;
        cur.aN = (cur.aN ?? 0) + 1;
        cur.aMax = Math.max(cur.aMax ?? 0, a);
      }
    } else if (last && last.out === null) last.out = now;
  }
  for (const r of x.line?.recent ?? []) {
    const t = byId.get(r.id);
    if (t && !t.anodized) {
      t.anodized = { at: Number(r.at) || now, coatingUm: Number(r.coatingUm) || 0, ah: Number(r.ah) || 0 };
      const last = t.baths[t.baths.length - 1];
      if (last && last.out === null) last.out = now;
    }
  }
  for (const d of x.oven?.dried ?? []) {
    const t = byId.get(d.id);
    if (t && t.dried === null) t.dried = Number(d.at) || now;
  }
  const shelf = new Set((x.qc?.shelf ?? []).map((s: any) => s.id));
  for (const r of x.qc?.results ?? []) {
    const t = byId.get(r.id);
    if (!t) continue;
    if (!t.qc) t.qc = { at: Number(r.at) || now, meanUm: r.meanUm, minUm: r.minUm, maxUm: r.maxUm, verdict: r.verdict, parts: r.parts, rejected: r.rejected };
    if (t.packed === null && !shelf.has(r.id)) t.packed = now;
  }
  return [...byId.values()].sort((a, z) => a.hungAt - z.hungAt).slice(-kept);
}
