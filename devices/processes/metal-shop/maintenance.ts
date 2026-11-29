/**
 * The shop's maintenance list (iot AGENTS_TO_DO.md 2026-11-28, stage 4 - the user: the factory's own, nothing
 * shared with the aquarium; the principle only - what is due soon, the list and when): pure - from the other
 * processes' metrics, each task its due moment (null - by a state, not a time) and its urgency:
 *  - the CNC tools - their life left (a worn one - now);
 *  - the bar stock - under its minimum (now), near it (soon);
 *  - the chemistry's concentrates - their days left (the tank's state: reorder / critical - now);
 *  - the filter press's cloth - its pressure drop against its limit;
 *  - the baths' levels - a top-up under `bathLowPct`;
 *  - the DI water's resin - its conductivity near its limit.
 * The texts are English keys with {{params}} - the panel translates them.
 */

export interface MaintenanceSpec {
  soonH: number; // a task due within this - "soon"
  bathLowPct: number; // a bath under this level - its top-up
  stockSoonFactor: number; // the bar stock under its minimum x this - "soon"
  pressSoonShare: number; // the press's pressure drop over this share of its limit - "soon"
  diSoonShare: number; // the DI water's conductivity over this share of its limit - "soon"
}

export const MAINTENANCE: MaintenanceSpec = { soonH: 24, bathLowPct: 85, stockSoonFactor: 1.5, pressSoonShare: 0.8, diSoonShare: 0.8 };

export type Urgency = "now" | "soon" | "planned";

export interface Task {
  key: string;
  what: string; // an English key with {{params}}
  where: string; // the zone's key (the panel's room)
  dueAt: number | null; // ms; null - by a state
  urgency: Urgency;
  params: Record<string, string | number>;
}

export interface MaintenanceInput {
  mach?: any; // machining's metrics
  line?: any; // anodizing-line's metrics
  chem?: any; // chem-wastewater's metrics
  util?: any; // shop-utilities' metrics
}

const r1 = (x: number) => Math.round(x * 10) / 10;

/** The tasks, the most urgent first (now, then soon, then planned; each by its due moment). */
export function maintenanceTasks(spec: MaintenanceSpec, x: MaintenanceInput, now: number): Task[] {
  const tasks: Task[] = [];
  const by = (dueAt: number | null): Urgency => (dueAt === null ? "planned" : dueAt <= now ? "now" : dueAt - now <= spec.soonH * 3_600_000 ? "soon" : "planned");
  for (const m of x.mach?.machines ?? []) {
    const left = Number(m.toolLeftMin);
    if (!Number.isFinite(left)) continue;
    const dueAt = m.state === "alarm" ? now : now + Math.max(0, left) * 60_000;
    tasks.push({ key: `tool:${m.name}`, what: "{{name}} - change the tool", where: "cnc", dueAt, urgency: by(dueAt), params: { name: m.name, min: Math.round(left) } });
  }
  for (const s of x.mach?.stock ?? []) {
    const stockM = Number(s.stockM);
    const minM = Number(s.minM);
    if (!Number.isFinite(stockM) || !Number.isFinite(minM)) continue;
    const urgency: Urgency | null = stockM < minM ? "now" : stockM < minM * spec.stockSoonFactor ? "soon" : null;
    if (urgency)
      tasks.push({ key: `stock:${s.key}`, what: "{{name}} - order bars ({{m}} m, its minimum {{min}} m)", where: "warehouse", dueAt: urgency === "now" ? now : null, urgency, params: { name: s.name, m: r1(stockM), min: minM } });
  }
  for (const t of x.chem?.tanks ?? []) {
    const days = t.daysLeft === null || t.daysLeft === undefined ? null : Number(t.daysLeft);
    const dueAt = t.state === "reorder" || t.state === "critical" ? now : days === null ? null : now + days * 86_400_000;
    tasks.push({ key: `tank:${t.key}`, what: "{{name}} - order a delivery ({{pct}} %)", where: "chem", dueAt, urgency: by(dueAt), params: { name: t.name, pct: Math.round(Number(t.levelPct) || 0) } });
  }
  const w = x.chem?.wastewater;
  const limit = Number(w?.dpLimitBar ?? x.chem?.spec?.dpLimitBar);
  if (w && Number.isFinite(Number(w.dpBar)) && Number.isFinite(limit) && limit > 0) {
    const share = Number(w.dpBar) / limit;
    const urgency: Urgency = share >= 1 ? "now" : share >= spec.pressSoonShare ? "soon" : "planned";
    tasks.push({ key: "press:cloth", what: "The filter press - change its cloth ({{bar}} of {{limit}} bar)", where: "chem", dueAt: urgency === "now" ? now : null, urgency, params: { bar: r1(Number(w.dpBar)), limit } });
  }
  for (const b of x.line?.baths ?? []) {
    const level = Number(b.levelPct);
    if (Number.isFinite(level) && level < spec.bathLowPct)
      tasks.push({ key: `bath:${b.name}`, what: "{{name}} - top it up ({{pct}} %)", where: "line", dueAt: now, urgency: "now", params: { name: b.name, pct: Math.round(level) } });
  }
  const di = x.util?.di;
  if (di && Number.isFinite(Number(di.uScm)) && Number(di.limit) > 0 && !(Number(di.regenLeftMin) > 0)) {
    const share = Number(di.uScm) / Number(di.limit);
    if (share >= spec.diSoonShare)
      tasks.push({ key: "di:resin", what: "DI water - regenerate the column ({{uScm}} of {{limit}} µS/cm)", where: "utilities", dueAt: share >= 1 ? now : null, urgency: share >= 1 ? "now" : "soon", params: { uScm: r1(Number(di.uScm)), limit: Number(di.limit) } });
  }
  const rank: Record<Urgency, number> = { now: 0, soon: 1, planned: 2 };
  return tasks.sort((a, z) => rank[a.urgency] - rank[z.urgency] || (a.dueAt ?? Infinity) - (z.dueAt ?? Infinity));
}
