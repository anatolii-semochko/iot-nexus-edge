// What is new in a node's sample numbers since the last look (nodeSamples.ts) - pure.

export interface SamplePoint {
  bootId: number;
  seq: number;
  at: string;
}

export interface SampleGap {
  kind: "gap" | "restart";
  from: string;
  to: string;
  missed: number;
}

/** A node as the device-service reports it (transport.NodeSamples). */
export interface NodeSamples {
  devices: string[];
  first: SamplePoint;
  last: SamplePoint;
  gaps: (SampleGap & { id: number })[];
}

/** The last number kept of a node, and the device-service's run and its last break already written down. */
export interface SampleState extends SamplePoint {
  session: string;
  gapId: number;
}

const HALF = 2 ** 31;

/** The break between the last number kept and the first one the device-service heard after its own restart. */
export function bridge(kept: SamplePoint, first: SamplePoint): SampleGap | null {
  if (kept.bootId !== first.bootId) return { kind: "restart", from: kept.at, to: first.at, missed: Math.max(0, first.seq - 1) };
  const step = (first.seq - kept.seq) >>> 0; // the counter is 32 bits
  return step > 1 && step <= HALF ? { kind: "gap", from: kept.at, to: first.at, missed: step - 1 } : null;
}

/** The breaks not written down yet, and the state to keep. */
export function newGaps(kept: SampleState | undefined, session: string, now: NodeSamples): { gaps: SampleGap[]; state: SampleState } {
  const sameRun = kept?.session === session;
  const before = kept && !sameRun ? bridge(kept, now.first) : null;
  const fresh = now.gaps.filter((g) => !sameRun || g.id > kept.gapId);
  return {
    gaps: [...(before ? [before] : []), ...fresh.map(({ kind, from, to, missed }) => ({ kind, from, to, missed }))],
    state: { ...now.last, session, gapId: now.gaps.at(-1)?.id ?? (sameRun ? kept.gapId : 0) },
  };
}
