/**
 * The shop's event log (iot AGENTS_TO_DO.md 2026-11-29, item 6.3 - who, what, when): pure - the events between
 * two snapshots of the other processes' metrics (the shop's process takes one each tick), so no process logs on
 * its own:
 *  - a machine's state changed (CNC: in cycle, waits, setup, tool change...);
 *  - a bar anodized (the line's recent bars), a batch dried (the oven's dried), parts packed and stored, a
 *    pallet shipped (QC);
 *  - a person set off with something (the operator, the line's worker, the packer - their plans' walks);
 *  - a maintenance task became due now.
 * The texts are English keys with {{params}} - the panel translates them.
 */

export interface ShopEvent {
  at: number;
  who: string; // an English key: the machine's / the person's / the place's name
  what: string; // an English key with {{params}}
  params: Record<string, string | number>;
}

/** What the log compares between ticks. */
export interface Snapshot {
  machines: Record<string, string>; // name -> state
  bars: string[]; // the line's recent finished bars' ids
  dried: string[]; // the oven's dried batches' ids
  packed: number; // QC's parts packed today
  stored: number; // the warehouse's packs
  shipped: number; // the pallets shipped
  walks: Record<string, string>; // a person -> his current walk's key (t0:to:carry)
  due: string[]; // the maintenance tasks due now - their keys
}

export const snapshotOf = (x: { mach?: any; line?: any; oven?: any; qc?: any; maintenance?: { key: string; urgency: string }[] }, now: number): Snapshot => {
  // the person's walk now - from its first leg to its last (through the doors), keyed by its start
  const walk = (p: any) => {
    const plan: any[] = p?.plan ?? [];
    const moving = (s: any) => s && s.from !== s.to;
    let i = plan.findIndex((s) => s.t0 <= now && now < s.t1 && moving(s));
    if (i < 0) return "";
    let a = i;
    while (moving(plan[a - 1]) && plan[a - 1].t1 === plan[a].t0) a--;
    while (moving(plan[i + 1]) && plan[i + 1].t0 === plan[i].t1) i++;
    return `${plan[a].t0}:${plan[i].to}:${plan[i].carry ?? ""}`;
  };
  return {
    machines: Object.fromEntries((x.mach?.machines ?? []).map((m: any) => [m.name, m.state])),
    bars: (x.line?.recent ?? []).map((b: any) => b.id),
    dried: (x.oven?.dried ?? []).map((b: any) => b.id),
    packed: Number(x.qc?.today?.packed) || 0,
    stored: Number(x.qc?.store?.packs) || 0,
    shipped: Number(x.qc?.store?.shipped) || 0,
    walks: {
      "CNC operator": walk(x.mach?.operator),
      "Line worker": walk(x.line?.crew?.worker),
      Packer: walk(x.qc?.packer),
    },
    due: (x.maintenance ?? []).filter((t) => t.urgency === "now").map((t) => t.key),
  };
};

const MACHINE_TEXT: Record<string, string> = {
  run: "a cycle started",
  wait: "waits for the operator",
  load: "being loaded",
  setup: "setup",
  alarm: "the tool is worn",
  idle: "no blanks",
  off: "off",
};

/** The events from `prev` to `cur` (`prev` null - the first tick: none); `x` - the current metrics for details. */
export function eventsBetween(prev: Snapshot | null, cur: Snapshot, x: { line?: any; maintenance?: { key: string; what: string; params: Record<string, string | number> }[] }, now: number): ShopEvent[] {
  if (!prev) return [];
  const out: ShopEvent[] = [];
  for (const [name, state] of Object.entries(cur.machines))
    if (prev.machines[name] !== undefined && prev.machines[name] !== state) out.push({ at: now, who: name, what: MACHINE_TEXT[state] ?? state, params: {} });
  const recent = new Map((x.line?.recent ?? []).map((b: any) => [b.id, b]));
  for (const id of cur.bars)
    if (!prev.bars.includes(id)) {
      const b: any = recent.get(id);
      out.push({ at: now, who: "Anodizing line", what: "{{id}} anodized, {{um}} µm", params: { id, um: Number(b?.coatingUm) || 0 } });
    }
  for (const id of cur.dried) if (!prev.dried.includes(id)) out.push({ at: now, who: "Drying oven", what: "{{id}} dried", params: { id } });
  if (cur.packed > prev.packed) out.push({ at: now, who: "Packer", what: "{{n}} parts packed", params: { n: cur.packed - prev.packed } });
  if (cur.stored > prev.stored) out.push({ at: now, who: "Packer", what: "{{n}} packs to the warehouse", params: { n: cur.stored - prev.stored } });
  if (cur.shipped > prev.shipped) out.push({ at: now, who: "Warehouse", what: "{{n}} packs shipped", params: { n: cur.shipped - prev.shipped } });
  for (const [who, key] of Object.entries(cur.walks)) {
    if (!key || key === prev.walks[who]) continue;
    const [, to, carry] = key.split(":");
    out.push({ at: now, who, what: carry ? "carries the {{carry}} to {{to}}" : "goes to {{to}}", params: { to, ...(carry ? { carry } : {}) } });
  }
  const tasks = new Map((x.maintenance ?? []).map((t) => [t.key, t]));
  for (const key of cur.due)
    if (!prev.due.includes(key)) {
      const t = tasks.get(key);
      if (t) out.push({ at: now, who: "Maintenance", what: t.what, params: t.params });
    }
  return out;
}
