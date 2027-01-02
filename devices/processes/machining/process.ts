/**
 * "machining" process kind - the blanks and the CNC machining of a job shop (CORE Library package
 * devices/processes/machining/; the metal shop of the demo, iot AGENTS_TO_DO.md 2026-11-19, step 7): the band
 * saw (node type `band-saw`), the CNC machining centres (`cnc-machine`), the bar stock.
 *
 * Every `simulation.intervalSeconds` (default 10):
 *  1. the shift (`shift` - the weekdays' hours): off it everything stops; at its start the stock under its
 *     minimum is delivered (`materials[].lotM`); `deliveryEveryMin` - also every so often on the shift (a shift round the
 *     clock never starts again - the demo's test profile);
 *  2. the saw (model.ts sawStep) cuts the blanks for the machine with the fewest in its buffer; each machine
 *     (machineStep) runs its jobs in turn - the setup, the cycles while it has blanks, the tool's change; the
 *     operator (operator.ts, `operator` - his places, pace and steps) serves them - a machine waits for him
 *     (a part out, a blank in, a setup attended); his plan goes to the metrics (`operator`) - the panel draws him;
 *     A manned saw (`packerProcessId` - the QC process whose packer cuts, 2026-11-26, step A7): it cuts only while
 *     he stands at it (his plan in that process's metrics), from the saw's rack (`sawStock` - the bars he brings
 *     from the warehouse's stock: his `bars` moments);
 *  3. a simulated unit gets its readings (the power, the spindle's / the blade's speed); the switches written
 *     (AUTO): the saw's cutting, each machine's cycle;
 *  4. today's account (the parts, the cuts, the kWh), OEE (the quality from QC - `qcProcessId`), WEM (a
 *     material under its minimum, a machine's tool alarm), metrics (the panel), series `mach.*`;
 *  5. the finished parts' tray (iot AGENTS_TO_DO.md 2026-11-24): each part the operator puts in, each new bar the
 *     anodizing line loads (`lineProcessId` - its metrics' `cart.lastLoadAt`) takes its `partsPerBar` out.
 */
import { localParts } from "../../lib/localTime.ts";
import { wem } from "../../lib/wem.ts";
import { isStopped, newButtons, press, pressCommands, pressesAhead, resetStale, type Buttons } from "../../lib/buttons.ts";
import { ACTIVITY_CODE, activityOf, personMetrics, tallyActivity, type DayActivity } from "../../lib/person.ts";
import { deliver, machineStep, oeeOf, sawStep, type Job, type Machine, type Material, type Saw, type ShopSpec } from "./model.ts";
import { OPERATOR, applyOperator, newOperator, planOperator, type Operator, type OperatorSpec } from "./operator.ts";

const DEFAULT_INTERVAL_S = 10;
// a machine's state as a number for its state series: in cycle the highest, stopped the lowest
const STATE_CODE: Record<string, number> = { run: 4, setup: 3, wait: 2, load: 2, idle: 1, off: 0, alarm: -1, stop: -2 };
// a stop (the red button) nobody cleared - the worker clears it after this, min (the config's `buttons.resetMin`)
const RESET_MIN = 3;

const SPEC: ShopSpec = { cutS: 45, kerfMm: 3, bufferMax: 12, toolLifeMin: 240, toolChangeMin: 8 };
// the electric power by the state, kW (a running cycle - its base plus the cut's wave); the speeds
const POWER = { run: 4.5, runWave: 3, setup: 1.2, idle: 0.9, alarm: 0.9, wait: 0.9, load: 0.9, off: 0 };
const SAW_KW = { cutting: 3.2, idle: 0.3 };
const SPINDLE_RPM = 8000;
const BLADE_RPM = 1450;
// a bar's parts when the line's config doesn't say (the anodizing line's own default)
const PARTS_PER_BAR = 40;

interface Unit {
  nodeId?: number;
  devices?: Record<string, number>;
}

interface MachiningConfig {
  timeZone?: string;
  qcProcessId?: number;
  lineProcessId?: number;
  shift?: { fromH: number; toH: number; days: number[] };
  deliveryEveryMin?: number;
  // the finished parts' tray holds this many (more - to the buffer rack, not counted here); none - 4 bars' parts
  trayMax?: number;
  packerProcessId?: number;
  operator?: Partial<OperatorSpec>;
  spec?: Partial<ShopSpec>;
  materials?: Material[];
  jobs?: Job[];
  machines?: (Unit & { name: string; startJob?: number })[];
  saw?: Unit;
  buttons?: { resetMin?: number };
  simulation?: { intervalSeconds?: number };
}

const r = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

const freshMachine = (name: string, job: number): Machine => ({
  name,
  state: "off",
  job,
  done: 0,
  blanks: 0,
  cycleLeftS: 0,
  setupLeftS: 0,
  alarmLeftS: 0,
  toolLeftMin: SPEC.toolLifeMin,
  runS: 0,
  plannedS: 0,
  parts: 0,
  idealS: 0,
  hasPart: false,
  next: "run",
  attended: false,
  served: false,
  waitS: 0,
});

export default function registerMachining(register: any, { apiClient, logger, stepDue, tickIntervalMs }: any): void {
  const systemTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const states = new Map<
    number,
    { lastRun: number; date: string; onShift: boolean | null; deliveredAt: number; stock: Material[]; machines: Machine[]; operator: Operator; saw: Saw; kwh: number; sawStock: Record<string, number>; barsSeen: number; tray: number; lineLoadAt: number | null; declared: boolean; opDay: DayActivity | null; buttons: Buttons; sawAt: boolean }
  >();

  register("machining", async (process: any) => {
    const now = Date.now();
    const config: MachiningConfig = process.config ?? {};
    const intervalMs = Math.max(tickIntervalMs, (config.simulation?.intervalSeconds ?? DEFAULT_INTERVAL_S) * 1000); // no step comes more often than the tick
    let st = states.get(process.id);
    if (st && !stepDue(process.id, intervalMs, st.lastRun, now)) return;
    const local = localParts(now, config.timeZone || systemTimeZone);
    const spec: ShopSpec = { ...SPEC, ...(config.spec ?? {}) };
    const jobs = config.jobs ?? [];
    const units = config.machines ?? [];
    if (!jobs.length || !units.length) {
      await apiClient.syncMessages(process.id, "warning", [{ code: "not_configured", level: 1, ...wem("No machines or no jobs - nothing runs") }]);
      await apiClient.setWarning(process.id, true);
      return;
    }
    if (!st) {
      // the stock, the machines and the day's account survive a restart (the last metrics)
      const m = process.metrics ?? {};
      const today = m.today?.date === local.date;
      const savedStock = new Map<string, number>((m.stock ?? []).map((s: any) => [s.key, Number(s.stockM)]));
      const savedMachines = new Map<string, any>((m.machines ?? []).map((x: any) => [x.name, x]));
      st = {
        lastRun: 0,
        date: local.date,
        onShift: null,
        deliveredAt: now,
        stock: (config.materials ?? []).map((s) => ({ ...s, stockM: Number.isFinite(savedStock.get(s.key)) ? savedStock.get(s.key)! : s.stockM })),
        machines: units.map((u, i) => {
          const fresh = freshMachine(u.name, (u.startJob ?? i) % jobs.length);
          const x = savedMachines.get(u.name);
          if (!x?.raw) return fresh;
          // the operator's tasks are not kept - planned again
          // (`idealS` since 2026-11-28 - an older state's cycles counted at their norm)
          const raw = { ...fresh, ...x.raw, idealS: x.raw.idealS ?? x.raw.runS ?? 0, served: false, attended: false };
          return today ? raw : { ...raw, runS: 0, plannedS: 0, parts: 0, idealS: 0, stateS: {} };
        }),
        operator: newOperator({ ...OPERATOR, ...(config.operator ?? {}) }),
        // the operator's time today by activity (survives a restart - the last metrics)
        opDay: m.operatorDay ?? null,
        // the saw's rack (a manned saw's) survives a restart; the packer's bar moments taken by their time
        sawStock: Object.fromEntries((m.sawStock ?? []).map((x: any) => [x.key, Number(x.stockM) || 0])),
        barsSeen: Number(m.barsSeen) || now,
        saw: { cutting: null, cutLeftS: 0, cuts: today ? Number(m.saw?.cuts) || 0 : 0 },
        kwh: today ? Number(m.today?.kwh) || 0 : 0,
        // the finished parts' tray survives a restart (the last metrics)
        tray: Number(m.tray?.parts) || 0,
        lineLoadAt: Number(m.tray?.lineLoadAt) || null,
        declared: false,
        // the action panels (lib/buttons.ts) - their presses and stops survive a restart
        buttons: newButtons(m.buttons),
        sawAt: false,
      };
      states.set(process.id, st);
    }
    const seconds = st.lastRun ? Math.min(intervalMs * 3, now - st.lastRun) / 1000 : intervalMs / 1000;
    st.lastRun = now;
    if (st.date !== local.date) {
      st.date = local.date;
      st.saw.cuts = 0;
      st.kwh = 0;
      for (const m of st.machines) Object.assign(m, { runS: 0, plannedS: 0, parts: 0, idealS: 0, stateS: {} });
    }

    // the action panels: a person's presses (the panel's commands), the stops left too long cleared
    const panelUnits = [...units.map((_, k) => `cnc${k + 1}`), "saw"];
    await pressCommands(apiClient, process, st.buttons, panelUnits, now);
    resetStale(st.buttons, now, config.buttons?.resetMin ?? RESET_MIN);
    st.machines.forEach((m, k) => (m.stopped = isStopped(st!.buttons, `cnc${k + 1}`)));

    // 1. the shift, the deliveries at its start
    const shift = config.shift ?? { fromH: 6, toH: 22, days: [1, 2, 3, 4, 5] };
    const onShift = shift.days.includes(local.weekday) && local.hour >= shift.fromH && local.hour < shift.toH;
    const every = Number(config.deliveryEveryMin) || 0;
    const due = onShift && every > 0 && now - st.deliveredAt >= every * 60_000;
    const delivered = (st.onShift === false && onShift) || due ? deliver(st.stock) : [];
    if (delivered.length || due) st.deliveredAt = now;
    st.onShift = onShift;

    // 2. the saw and the machines; a manned saw - from its rack, while the packer is at it
    const crew = config.packerProcessId ? (await apiClient.listProcesses()).find((p: any) => p.id === config.packerProcessId)?.metrics : null;
    const mannedSaw = !!config.packerProcessId;
    if (mannedSaw)
      for (const b of crew?.bars ?? []) {
        if (!(b?.at > st.barsSeen) || typeof b.key !== "string") continue;
        st.barsSeen = b.at;
        const mat = st.stock.find((x) => x.key === b.key);
        if (b.to === "taken" && mat) mat.stockM = r(Math.max(0, mat.stockM - Number(b.m)), 3);
        if (b.to === "put") st.sawStock[b.key] = r((st.sawStock[b.key] ?? 0) + Number(b.m), 3);
      }
    const atSaw = !mannedSaw || crew?.packer?.atSaw === true;
    // the packer at the saw presses its green button - the cutting starts (2026-11-29)
    if (mannedSaw && atSaw && !st.sawAt) press(st.buttons, "saw", "ok", now);
    st.sawAt = atSaw;
    const sawAttended = atSaw && !isStopped(st.buttons, "saw");
    if (mannedSaw) {
      const rack = st.stock.map((x) => ({ ...x, stockM: st!.sawStock[x.key] ?? 0 }));
      sawStep(spec, st.saw, st.machines, jobs, rack, seconds, onShift && sawAttended);
      for (const x of rack) st.sawStock[x.key] = x.stockM;
    } else sawStep(spec, st.saw, st.machines, jobs, st.stock, seconds, onShift);
    let parts = 0;
    // the utilisation (stage 3, 2026-11-28): each machine's time today by its state (on the shift), the operator's by
    // his activity
    if (onShift) {
      for (const m of st.machines) {
        m.stateS = m.stateS ?? {};
        const key = m.stopped ? "stop" : m.state;
        m.stateS[key] = (m.stateS[key] ?? 0) + seconds;
      }
      st.opDay = tallyActivity(st.opDay, local.date, activityOf(st.operator, now), seconds);
    }
    for (const m of st.machines) parts += machineStep(spec, m, jobs, seconds, onShift);
    // the operator: his steps due done, the next task planned
    const opSpec: OperatorSpec = { ...OPERATOR, ...(config.operator ?? {}) };
    const put = applyOperator(st.operator, st.machines, jobs, now, (k, at) => press(st!.buttons, `cnc${k + 1}`, "ok", at));
    if (onShift) planOperator(opSpec, st.operator, st.machines, now);
    const wave = (k: number) => Math.abs(Math.sin(now / 23_000 + k * 1.7));
    const machineKw = st.machines.map((m, k) => (m.stopped ? POWER.idle : m.state === "run" ? POWER.run + POWER.runWave * wave(k) : POWER[m.state]));
    const sawKw = st.saw.cutting ? SAW_KW.cutting : onShift ? SAW_KW.idle : 0;
    const powerKw = sawKw + machineKw.reduce((a, b) => a + b, 0);
    st.kwh += (powerKw * seconds) / 3600;

    // 3. readings and switches
    const nodes = new Map<number, any>((await apiClient.listNodes()).map((n: any) => [n.id, n]));
    const sim = (u?: Unit) => u?.nodeId !== undefined && nodes.get(u.nodeId)?.simulated === true;
    const writes: { id: number; value: unknown }[] = [];
    const auto: Promise<unknown>[] = [];
    const sawU = config.saw;
    if (sim(sawU)) {
      if (typeof sawU?.devices?.power === "number") writes.push({ id: sawU.devices.power, value: r(sawKw, 2) });
      if (typeof sawU?.devices?.speed === "number") writes.push({ id: sawU.devices.speed, value: st.saw.cutting ? BLADE_RPM : 0 });
    }
    if (typeof sawU?.devices?.relay === "number") auto.push(apiClient.setDeviceAuto(sawU.devices.relay, st.saw.cutting !== null));
    units.forEach((u, k) => {
      const m = st!.machines[k];
      if (sim(u)) {
        if (typeof u.devices?.power === "number") writes.push({ id: u.devices.power, value: r(machineKw[k], 2) });
        if (typeof u.devices?.speed === "number")
          writes.push({ id: u.devices.speed, value: m.state === "run" ? Math.round(SPINDLE_RPM * (0.8 + 0.2 * wave(k))) : 0 });
      }
      if (typeof u.devices?.cycle === "number") auto.push(apiClient.setDeviceAuto(u.devices.cycle, m.state === "run" && !m.stopped));
    });
    await Promise.allSettled([writes.length ? apiClient.simulateDevices(writes) : Promise.resolve(), ...auto]);

    // 4. OEE (the quality from QC), WEM, metrics, series
    const others = config.qcProcessId || config.lineProcessId ? await apiClient.listProcesses() : [];
    const qc = others.find((p: any) => p.id === config.qcProcessId)?.metrics;
    const quality = 1 - (Number(qc?.today?.rejectsPct) || 0) / 100;
    // 5. the finished parts' tray: the parts made in, a bar the line loads (a new `lastLoadAt`) takes its parts out
    st.tray += put;
    const line = others.find((p: any) => p.id === config.lineProcessId);
    const loadAt = Number(line?.metrics?.cart?.lastLoadAt) || null;
    const perBar = Number(line?.config?.line?.partsPerBar) || PARTS_PER_BAR;
    if (loadAt && st.lineLoadAt !== null && loadAt > st.lineLoadAt) st.tray = Math.max(0, st.tray - perBar);
    if (loadAt) st.lineLoadAt = loadAt;
    st.tray = Math.min(st.tray, Number(config.trayMax) > 0 ? Number(config.trayMax) : perBar * 4);
    const warnings: any[] = [];
    for (const s of st.stock)
      if (s.stockM < s.minM)
        warnings.push({ code: `stock_${s.key}`, level: 1, ...wem("{{name}} - {{m}} m in stock, its minimum {{min}} m", { name: s.name, m: r(s.stockM, 1), min: s.minM }) });
    for (const [unit, since] of Object.entries(st.buttons.stopped))
      if (since) warnings.push({ code: `stop_${unit}`, level: 2, ...wem("{{name}} - an alarm stop (its red button), waits for the green one", { name: unit === "saw" ? "Band saw" : (units[Number(unit.slice(3)) - 1]?.name ?? unit) }) });
    for (const m of st.machines)
      if (m.state === "alarm") warnings.push({ code: `tool_${m.name}`, level: 1, ...wem("{{name}} - the tool is worn, its change", { name: m.name }) });
    await apiClient.syncMessages(process.id, "warning", warnings);
    await apiClient.setWarning(process.id, warnings.length > 0);
    if (!st.declared) {
      try {
        await apiClient.declareSeries(process.id, [
          { valueKey: "mach.powerKw", name: "Machining - electricity", unit: "kW", kind: "gauge", mode: "period", periodS: 300 },
          { valueKey: "mach.parts", name: "Machining - parts today", unit: "", kind: "gauge", mode: "period", periodS: 300 },
          ...units.map((u, k) => ({ valueKey: `mach.m${k}.powerKw`, name: `${u.name} - electricity`, unit: "kW", kind: "gauge", mode: "period", periodS: 300 })),
          // the machine's state as a step (STATE_CODE - the zone popup's device panel, 2026-11-28)
          ...units.map((u, k) => ({ valueKey: `mach.m${k}.state`, name: `${u.name} - state`, unit: "", kind: "state", mode: "change", maxIntervalS: 3600 })),
          { valueKey: "mach.operator.activity", name: "CNC operator - activity (2 work, 1 walk, 0 idle)", unit: "", kind: "state", mode: "change", maxIntervalS: 3600 },
        ]);
        st.declared = true;
      } catch (err) {
        logger.warn({ processId: process.id, err }, "machining: failed to declare the series");
      }
    }
    const partsToday = st.machines.reduce((a, m) => a + m.parts, 0);
    const factors = st.machines.map((m) => oeeOf(m, quality));
    const oees = factors.map((f) => f.oee);
    const values: Record<string, number> = { "mach.powerKw": r(powerKw, 2), "mach.parts": partsToday };
    machineKw.forEach((kw, k) => (values[`mach.m${k}.powerKw`] = r(kw, 2)));
    st.machines.forEach((m, k) => (values[`mach.m${k}.state`] = STATE_CODE[m.stopped ? "stop" : m.state] ?? 0));
    values["mach.operator.activity"] = ACTIVITY_CODE[activityOf(st.operator, now)];
    await apiClient.setMetrics(process.id, {
      onShift,
      powerKw: r(powerKw, 2),
      // the cut's end (ms) and its whole time (s) - the panel plays the feed, the cut and the blank's way out on its clock
      saw: {
        cutting: st.saw.cutting,
        cuts: st.saw.cuts,
        powerKw: r(sawKw, 2),
        endAt: st.saw.cutting ? Math.round(now + st.saw.cutLeftS * 1000) : null,
        spanS: spec.cutS,
        // a manned saw: the packer at it
        attended: sawAttended,
        // each machine's blanks' buffer (the tray by the CNC - the panel's gauge)
        bufferMax: spec.bufferMax,
      },
      // the finished parts' tray (the panel's gauge over it); `perBar` - a bar's parts, `lineLoadAt` - the line's last
      // load counted
      tray: { parts: st.tray, perBar, lineLoadAt: st.lineLoadAt },
      // `lotM` - a delivery (the panel's rack: its bars against the minimum and a lot over it)
      stock: st.stock.map((s) => ({ key: s.key, name: s.name, stockM: r(s.stockM, 2), minM: s.minM, lotM: s.lotM })),
      // a manned saw's rack (m by material), the packer's bar moments taken up to
      sawStock: mannedSaw ? st.stock.map((s) => ({ key: s.key, name: s.name, stockM: r(st!.sawStock[s.key] ?? 0, 2) })) : null,
      barsSeen: st.barsSeen,
      delivered,
      // the operator's plan (the panel draws him and what he carries)
      operator: personMetrics(st.operator),
      // the operator's time today by activity, s (the utilisation's popup)
      operatorDay: st.opDay,
      // the action panels: the last presses, the units stopped (the panel lights the buttons)
      buttons: { ...st.buttons, ahead: pressesAhead(st.operator.effects, (e) => (e.kind === "press" ? `cnc${e.k + 1}` : null)) },
      // this update's time (ms) - a panel whose clock is far off corrects its timers by it
      at: now,
      machines: st.machines.map((m, k) => {
        const job = jobs[m.job];
        return {
          name: m.name,
          state: m.state,
          stopped: !!m.stopped,
          program: job?.program,
          material: job?.material ?? null,
          part: job?.part,
          done: m.done,
          qty: job?.qty,
          blanks: m.blanks,
          cycleS: job?.cycleS,
          cycleLeftS: m.state === "run" ? Math.max(0, Math.round(m.cycleLeftS)) : null,
          setupLeftMin: m.state === "setup" ? r(m.setupLeftS / 60, 1) : null,
          // when the state's time ends (ms) - the panel's timers count to it on its clock (not from each update)
          endAt:
            m.state === "run" ? Math.round(now + m.cycleLeftS * 1000)
            : m.state === "setup" && m.attended ? Math.round(now + m.setupLeftS * 1000)
            : m.state === "alarm" && m.attended ? Math.round(now + m.alarmLeftS * 1000)
            : null,
          // the state's whole time, s (the timer's ring)
          spanS: m.state === "run" ? job?.cycleS : m.state === "setup" ? (job?.setupMin ?? 0) * 60 : m.state === "alarm" ? spec.toolChangeMin * 60 : null,
          // a finished part inside; the operator at its setup / tool's change (the panel's light - waiting for him)
          hasPart: m.hasPart,
          attended: m.attended,
          toolLeftMin: Math.round(m.toolLeftMin),
          powerKw: r(machineKw[k], 2),
          parts: m.parts,
          oeePct: Math.round(oees[k] * 100),
          // the OEE's factors, % (the efficiency's popup)
          oeeFactors: {
            availability: Math.round(factors[k].availability * 100),
            performance: Math.round(factors[k].performance * 100),
            quality: Math.round(factors[k].quality * 100),
          },
          runMin: r(m.runS / 60, 1),
          // today's minutes by state (the utilisation's popup - its downtime's reasons)
          stateMin: Object.fromEntries(Object.entries(m.stateS ?? {}).map(([k, v]) => [k, r(v / 60, 1)])),
          plannedMin: r(m.plannedS / 60, 1),
          raw: { ...m },
        };
      }),
      today: { date: local.date, parts: partsToday, finished: parts, cuts: st.saw.cuts, kwh: r(st.kwh, 2), oeePct: Math.round((oees.reduce((a, b) => a + b, 0) / oees.length) * 100) },
      values,
    });
  });
}
