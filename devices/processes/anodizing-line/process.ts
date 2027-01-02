/**
 * "anodizing-line" process kind - a surface-treatment line on flight bars (CORE Library package
 * devices/processes/anodizing-line/; the metal shop of the demo, iot AGENTS_TO_DO.md 2026-11-18): the baths
 * (node type `process-bath` - a heater and / or a cooling coil, a temperature probe, a level sensor), the
 * hoist (`hoist` - its position, its lift), the rectifier of the anodize bath (`rectifier`).
 *
 * Every `simulation.intervalSeconds` (default 10):
 *  1. the baths' thermostats - the heater below the set point's band, the cooler above it (the anodize
 *     bath - the chiller takes the current's heat);
 *  2. the hoist and the bars (model.ts lineStep): a bar into the first bath every `loadEveryMin` while it
 *     is free, each bar to its next bath once its time is done and that bath is free, the longest waiting
 *     first, the finished ones unloaded - the parts counted;
 *     A manned line (`line.manned`, 2026-11-26 - the automation waits for a person): its worker and its cart
 *     (crew.ts, `crew` - their pace and steps) load the bars (the parts from the CNC's tray - the machining's
 *     `trayProcessId`) and unload them into the oven (`ovenProcessId` - room in it); the trays wait for him;
 *     their plans go to the metrics (`crew`) - the panel draws them;
 *  3. the rectifier: on while a bar is in the anodize bath, its current ramped up to `densityAdm2` x the
 *     bar's area over `rectifier.rampS`, the bar's coating and charge counted;
 *  4. a simulated unit gets its readings from the models: the baths' temperatures and levels, the hoist's
 *     position, the rectifier's voltage and current; a physical one is read;
 *  5. the outputs (AUTO): the heaters, the coolers, the hoist's lift, the rectifier's output;
 *  6. today's account (the bars, the parts, the electricity - the heaters, the chiller, the rectifier, the
 *     hoist), WEM (a bath off its band, a low level), metrics (the panel, the metal shop's), series `line.*`.
 */
import { isStopped, newButtons, press, pressCommands, pressesAhead, resetStale, type Buttons } from "../../lib/buttons.ts";
import { localParts } from "../../lib/localTime.ts";
import { ACTIVITY_CODE, activityOf, personMetrics, tallyActivity, type DayActivity } from "../../lib/person.ts";
import { CREW, applyCrew, newCrew, planCrew, type Crew, type CrewSpec } from "./crew.ts";
import { wem } from "../../lib/wem.ts";
import {
  anodizeVolts,
  barInAnodize,
  bathStep,
  coatingUm,
  doneAt,
  emptyLine,
  hoistPlan,
  inBath,
  levelStep,
  lineStep,
  stationOf,
  priceMode,
  thermostat,
  type PriceMode,
  type BathRole,
  type BathSpec,
  type Line,
  type LineSpec,
  type RecipeStep,
} from "./model.ts";

const DEFAULT_INTERVAL_S = 10;
// the chiller's electricity per kW of heat it takes out (its COP)
const CHILLER_COP = 3.2;
// the rectifier's efficiency, the hoist's drive while it moves
const RECTIFIER_EFF = 0.9;
const HOIST_KW = 1.5;
// a bath this far off its band raises a warning; a level under this
const OFF_BAND_K = 3;
const LOW_LEVEL_PCT = 80;
// the finished bars kept in the metrics
const RECENT = 12;
// a stop (a post's red button) nobody cleared - the worker clears it after this, min (the config's `buttons.resetMin`)
const RESET_MIN = 3;
// the line's action panels (lib/buttons.ts): the load post's, the unload post's
const PANELS = ["lineLoad", "lineUnload"];

interface BathConfig extends Omit<BathSpec, "nodeId"> {
  nodeId: number;
  devices?: { temperature?: number; level?: number; heater?: number; cooler?: number };
}

interface LineConfig {
  timeZone?: string;
  buttons?: { resetMin?: number };
  // the baths' heat by the electricity's price (2026-11-20): the Energy Field process whose metrics' `price.rank`
  // (0 - the day's cheapest, 1 - the dearest) sets the mode - cheap (<= cheapRank) stores heat to the band's top,
  // dear (>= dearRank) rides its bottom; the band itself is never left
  price?: { energyProcessId?: number; cheapRank?: number; dearRank?: number };
  line?: Partial<Omit<LineSpec, "baths" | "recipe">>;
  baths?: BathConfig[];
  recipe?: RecipeStep[];
  hoist?: { nodeId: number; devices?: { position?: number; lift?: number } };
  rectifier?: { nodeId: number; rampS?: number; devices?: { voltage?: number; current?: number; output?: number } };
  // a demo's sped-up line (its recipe's minutes short - the motion seen): the coating and the charge grow this many
  // times faster, so the bar still leaves the anodize bath with its real coating (QC's verdict unchanged); 1 - real
  coatingScale?: number;
  crew?: Partial<CrewSpec>;
  trayProcessId?: number;
  ovenProcessId?: number;
  simulation?: { intervalSeconds?: number };
}

const LINE_DEFAULTS: Omit<LineSpec, "baths" | "recipe"> = {
  pitchMm: 900,
  speedMmS: 250,
  liftS: 20,
  dripS: 15,
  leadS: 10,
  loadEveryMin: 14,
  barAreaDm2: 1900,
  partsPerBar: 40,
  densityAdm2: 1.5,
  ambientC: 18,
};

const ROLES: BathRole[] = ["degrease", "etch", "desmut", "anodize", "dye", "seal", "rinse"];

interface Today {
  date: string;
  bars: number;
  parts: number;
  kwh: number;
  ah: number;
  busyS: number; // a bar in the baths (the efficiency's utilisation)
  // the line empty - why, s: no parts on the CNC's tray, the oven full, else
  idleParts?: number;
  idleOven?: number;
  idleOther?: number;
  onS: number; // the process ran today
}

const r = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export default function registerAnodizingLine(register: any, { apiClient, logger, stepDue, tickIntervalMs }: any): void {
  const systemTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const states = new Map<
    number,
    {
      lastRun: number;
      temps: Map<number, number>;
      levels: Map<number, number>;
      thermo: Map<number, { heating: boolean; cooling: boolean }>;
      line: Line;
      crew: Crew;
      today: Today;
      declared: string | null;
      // the last finished bars (the next stations - the oven, QC - take their coating from here)
      recent: { id: string; coatingUm: number; ah: number; at: number }[];
      // the rectifier's output now
      rect: { on: boolean; currentA: number; voltageV: number; densityAdm2: number };
      // the line's worker's time today by activity (the utilisation's popup)
      workerDay: DayActivity | null;
      // the action panels' presses and stops (the oven's green pressed by this worker too - the panel lights it)
      buttons: Buttons;
    }
  >();

  register("anodizing-line", async (process: any) => {
    const now = Date.now();
    const config: LineConfig = process.config ?? {};
    const intervalMs = Math.max(tickIntervalMs, (config.simulation?.intervalSeconds ?? DEFAULT_INTERVAL_S) * 1000); // no step comes more often than the tick
    let st = states.get(process.id);
    if (st && !stepDue(process.id, intervalMs, st.lastRun, now)) return;
    const local = localParts(now, config.timeZone || systemTimeZone);
    const baths: BathConfig[] = (config.baths ?? []).filter((b) => ROLES.includes(b.role));
    const recipe = (config.recipe ?? []).filter((s) => s.bath >= 0 && s.bath < baths.length && s.minutes > 0);
    if (!baths.length || !recipe.length) {
      await apiClient.syncMessages(process.id, "warning", [{ code: "not_configured", level: 1, ...wem("The line has no baths or no recipe - nothing runs") }]);
      await apiClient.setWarning(process.id, true);
      return;
    }
    const spec: LineSpec = { ...LINE_DEFAULTS, ...(config.line ?? {}), baths, recipe };
    if (!st) {
      const m = process.metrics ?? {};
      const saved: Partial<Today> = m.today?.date === local.date ? m.today : {};
      st = {
        lastRun: 0,
        temps: new Map((m.baths ?? []).filter((b: any) => Number.isFinite(b.tempC)).map((b: any) => [b.nodeId, b.tempC])),
        levels: new Map((m.baths ?? []).filter((b: any) => Number.isFinite(b.levelPct)).map((b: any) => [b.nodeId, b.levelPct])),
        thermo: new Map(),
        line: emptyLine(),
        crew: newCrew(),
        today: { date: local.date, bars: 0, parts: 0, kwh: 0, ah: 0, busyS: 0, onS: 0, ...saved },
        declared: null,
        recent: Array.isArray(m.recent) ? m.recent.slice(-RECENT) : [],
        rect: { on: false, currentA: 0, voltageV: 0, densityAdm2: 0 },
        workerDay: m.crew?.workerDay ?? null,
        buttons: newButtons(m.buttons),
      };
      st.line.done = { bars: st.today.bars, parts: st.today.parts };
      // the bars in the baths survive a restart (the last metrics): each back in its bath, its time there
      // kept; a carried one - back where it was lifted from
      for (const b of m.bars ?? []) {
        // a manned line's trays' bars too (hung - step -1, done - the recipe's length)
        const lo = spec.manned ? -1 : 0;
        const hi = spec.manned ? recipe.length : recipe.length - 1;
        if (typeof b.id !== "string" || !Number.isInteger(b.step) || b.step < lo || b.step > hi) continue;
        st.line.bars.push({ id: b.id, step: b.step, inSince: now - (Number(b.elapsedMin) || 0) * 60_000, coatingUm: Number(b.coatingUm) || 0, ah: 0 });
      }
      const serials = st.line.bars.map((b) => Number(b.id.slice(2))).filter(Number.isFinite);
      st.line.serial = Math.max(st.today.bars, ...serials, 0);
      st.line.lastLoad = st.line.bars.length ? now : 0;
      states.set(process.id, st);
    }
    const seconds = st.lastRun ? Math.min(intervalMs * 3, now - st.lastRun) / 1000 : intervalMs / 1000;
    st.lastRun = now;
    if (st.today.date !== local.date) {
      st.today = { date: local.date, bars: 0, parts: 0, kwh: 0, ah: 0, busyS: 0, onS: 0 };
      st.line.done = { bars: 0, parts: 0 };
    }

    // which units are simulated; the physical ones' readings
    const nodes = new Map<number, { simulated: boolean }>((await apiClient.listNodes()).map((n: any) => [n.id, n]));
    const simulated = (nodeId: number | undefined) => nodeId !== undefined && nodes.get(nodeId)?.simulated === true;
    const readIds = [
      ...baths.filter((b) => !simulated(b.nodeId)).flatMap((b) => [b.devices?.temperature, b.devices?.level]),
      !simulated(config.hoist?.nodeId) ? config.hoist?.devices?.position : undefined,
    ].filter((x): x is number => typeof x === "number");
    const { values: readings } = readIds.length ? await apiClient.getDeviceValues(readIds) : { values: {} as Record<number, any> };
    const num = (id: number | undefined): number | null => {
      if (typeof id !== "number") return null;
      const v = readings?.[id];
      const n = v && v.source !== "error" ? Number(v.value) : NaN;
      return Number.isFinite(n) ? n : null;
    };
    for (const b of baths) {
      if (simulated(b.nodeId)) continue;
      const t = num(b.devices?.temperature);
      const l = num(b.devices?.level);
      if (t !== null) st.temps.set(b.nodeId, t);
      if (l !== null) st.levels.set(b.nodeId, l);
    }

    // the action panels: a person's presses, the stops left too long cleared; a post's red button stops the hoist
    await pressCommands(apiClient, process, st.buttons, PANELS, now);
    resetStale(st.buttons, now, config.buttons?.resetMin ?? RESET_MIN);
    const stopped = PANELS.some((u) => isStopped(st!.buttons, u));

    // 2. the hoist and the bars (stopped - the hoist where it is, the bars in their baths)
    const barsOut = new Map<number, number>();
    const finished = stopped ? [] : lineStep(spec, st.line, now, seconds, (station) => barsOut.set(station, (barsOut.get(station) ?? 0) + 1));
    // a manned line: its worker's steps due, his next job (the CNC's tray, the oven's room)
    const others = spec.manned && (config.trayProcessId || config.ovenProcessId) ? await apiClient.listProcesses() : [];
    const crewSpec: CrewSpec = { ...CREW, ...(config.crew ?? {}) };
    if (spec.manned) {
      finished.push(...applyCrew(spec, st.crew, st.line, now, (unit, at) => press(st!.buttons, unit, "ok", at)));
      const tray = others.find((p: any) => p.id === config.trayProcessId)?.metrics?.tray;
      const oven = others.find((p: any) => p.id === config.ovenProcessId)?.metrics;
      const trayParts = Number.isFinite(tray?.parts) ? Number(tray.parts) : null;
      const ovenRoom = oven
        ? (oven.drying?.length ?? 0) + (oven.queue?.length ?? 0) + (oven.out?.length ?? 0) < (Number(oven.capacity) || 1)
        : null;
      if (!stopped) planCrew(spec, crewSpec, st.crew, st.line, now, trayParts, ovenRoom);
      st.workerDay = tallyActivity(st.workerDay, local.date, activityOf(st.crew.worker, now), seconds);
      // the line empty - its downtime's reason (the utilisation's popup, 2026-11-28 stage 3)
      if (st.line.bars.length === 0) {
        const why = trayParts !== null && trayParts < spec.partsPerBar ? "idleParts" : ovenRoom === false ? "idleOven" : "idleOther";
        st.today[why] = (st.today[why] ?? 0) + seconds;
      }
    }
    for (const b of finished) st.recent.push({ id: b.id, coatingUm: r(b.coatingUm, 1), ah: r(b.ah, 0), at: now });
    st.recent = st.recent.slice(-RECENT);
    st.today.bars = st.line.done.bars;
    st.today.onS = (st.today.onS ?? 0) + seconds;
    if (st.line.bars.length > 0) st.today.busyS = (st.today.busyS ?? 0) + seconds;
    st.today.parts = st.line.done.parts;

    // 3. the rectifier: on while a bar is in the anodize bath, ramped up
    const anodizeIdx = baths.findIndex((b) => b.role === "anodize");
    // the rectifier's timer (2026-11-30): its current only for the step's time - a bar left longer in the bath (the
    // hoist busy elsewhere) grows no more coating; `live` - this step's seconds within that time
    const inAnodize = barInAnodize(spec, st.line);
    const rampMs = (config.rectifier?.rampS ?? 120) * 1000;
    const live = inAnodize ? Math.max(0, (Math.min(now, doneAt(spec, inAnodize)) - Math.max(now - seconds * 1000, inAnodize.inSince)) / 1000) : 0;
    if (inAnodize && anodizeIdx >= 0 && live > 0) {
      const share = Math.min(1, Math.max(0, (now - inAnodize.inSince) / rampMs));
      const density = spec.densityAdm2 * share;
      const tempC = st.temps.get(baths[anodizeIdx].nodeId) ?? baths[anodizeIdx].setpointC ?? 20;
      st.rect = { on: true, densityAdm2: density, currentA: density * spec.barAreaDm2, voltageV: anodizeVolts(density, tempC) };
      const scale = Number(config.coatingScale) > 0 ? Number(config.coatingScale) : 1;
      inAnodize.coatingUm += coatingUm(density, (live * scale) / 60);
      inAnodize.ah += (st.rect.currentA * live * scale) / 3600;
      st.today.ah += (st.rect.currentA * live * scale) / 3600;
    } else st.rect = { on: false, densityAdm2: 0, currentA: 0, voltageV: 0 };
    const rectKw = (st.rect.currentA * st.rect.voltageV) / 1000 / RECTIFIER_EFF;

    // the electricity's price now - the baths' mode
    const energy = config.price?.energyProcessId
      ? (await apiClient.listProcesses()).find((p: any) => p.id === config.price!.energyProcessId)?.metrics
      : null;
    const rank = Number.isFinite(Number(energy?.price?.rank)) ? Number(energy.price.rank) : null;
    const mode: PriceMode = priceMode(rank, config.price?.cheapRank, config.price?.dearRank);

    // 1. + 4. the baths: the thermostat, the simulated heat balance and level
    const hours = seconds / 3600;
    const writes: { id: number; value: unknown }[] = [];
    let heatersKw = 0;
    let chillerKw = 0;
    // the heat the cooling coils take now - the chiller's load (the shop-utilities process)
    let coolingKw = 0;
    const bathView = baths.map((b, i) => {
      const spec_ = b as BathSpec;
      const tempC = st!.temps.get(b.nodeId) ?? (b.setpointC ?? spec.ambientC);
      const levelPct = st!.levels.get(b.nodeId) ?? 92;
      const was = st!.thermo.get(b.nodeId) ?? { heating: false, cooling: false };
      const ctl = thermostat(spec_, tempC, was, mode);
      st!.thermo.set(b.nodeId, ctl);
      if (ctl.heating) heatersKw += b.heaterKw;
      if (ctl.cooling) {
        chillerKw += b.coolerKw / CHILLER_COP;
        coolingKw += b.coolerKw;
      }
      if (simulated(b.nodeId)) {
        const joule = i === anodizeIdx ? st!.rect.currentA * st!.rect.voltageV * 0.001 * 0.9 : 0;
        const t = bathStep(spec_, tempC, hours, ctl.heating, ctl.cooling, joule, spec.ambientC);
        const l = levelStep(spec_, levelPct, t, hours, barsOut.get(stationOf(i)) ?? 0);
        st!.temps.set(b.nodeId, t);
        st!.levels.set(b.nodeId, l);
        if (typeof b.devices?.temperature === "number") writes.push({ id: b.devices.temperature, value: r(t, 1) });
        if (typeof b.devices?.level === "number") writes.push({ id: b.devices.level, value: r(l, 1) });
      }
      const bar = st!.line.bars.find((x) => x.id !== st!.line.hoist.carrying && inBath(spec, x) && recipe[x.step].bath === i);
      return {
        nodeId: b.nodeId,
        name: b.name,
        role: b.role,
        tempC: r(st!.temps.get(b.nodeId) ?? tempC, 1),
        setC: b.setpointC,
        levelPct: r(st!.levels.get(b.nodeId) ?? levelPct, 1),
        heating: ctl.heating,
        cooling: ctl.cooling,
        barId: bar?.id ?? null,
        // its heater's electricity now (the consumption's popup)
        powerKw: ctl.heating ? b.heaterKw : 0,
      };
    });
    const h = st.line.hoist;
    if (simulated(config.hoist?.nodeId) && typeof config.hoist?.devices?.position === "number")
      writes.push({ id: config.hoist.devices.position, value: r(h.posMm, 0) });
    else {
      const pos = num(config.hoist?.devices?.position);
      if (pos !== null) h.posMm = pos;
    }
    const rd = config.rectifier?.devices ?? {};
    if (simulated(config.rectifier?.nodeId)) {
      if (typeof rd.voltage === "number") writes.push({ id: rd.voltage, value: r(st.rect.voltageV, 2) });
      if (typeof rd.current === "number") writes.push({ id: rd.current, value: r(st.rect.currentA, 1) });
    }
    const writing = writes.length ? apiClient.simulateDevices(writes) : Promise.resolve();

    // 5. the outputs (AUTO) - written on a change, re-asserted by the platform
    const outputs: Promise<unknown>[] = [];
    for (const b of baths) {
      const c = st.thermo.get(b.nodeId)!;
      if (typeof b.devices?.heater === "number") outputs.push(apiClient.setDeviceAuto(b.devices.heater, c.heating));
      if (typeof b.devices?.cooler === "number") outputs.push(apiClient.setDeviceAuto(b.devices.cooler, c.cooling));
    }
    if (typeof config.hoist?.devices?.lift === "number") outputs.push(apiClient.setDeviceAuto(config.hoist.devices.lift, h.carrying !== null));
    if (typeof rd.output === "number") outputs.push(apiClient.setDeviceAuto(rd.output, st.rect.on));
    await Promise.allSettled([writing, ...outputs]);

    // 6. the account, WEM, metrics, series
    const moving = h.state === "to-pick" || h.state === "carry" || h.state === "lift-up" || h.state === "lift-down";
    const powerKw = heatersKw + chillerKw + rectKw + (moving ? HOIST_KW : 0);
    st.today.kwh += powerKw * hours;
    const warnings = bathView.flatMap((b) => {
      const out: any[] = [];
      if (b.setC !== null) {
        const tol = (baths.find((x) => x.nodeId === b.nodeId)?.tolC ?? 2) / 2;
        if (Math.abs(b.tempC - b.setC) > tol + OFF_BAND_K)
          out.push({ code: `bath_${b.nodeId}_temp`, level: 1, ...wem("{{name}} at {{tempC}} C - its set point {{setC}} C", { name: b.name, tempC: b.tempC, setC: b.setC }) });
      }
      if (b.levelPct < LOW_LEVEL_PCT) out.push({ code: `bath_${b.nodeId}_level`, level: 1, ...wem("{{name}} - level {{levelPct}} %", { name: b.name, levelPct: b.levelPct }) });
      return out;
    });
    if (stopped) warnings.push({ code: "line_stop", level: 2, ...wem("The line - an alarm stop (a post's red button), waits for the green one") });
    await apiClient.syncMessages(process.id, "warning", warnings);
    await apiClient.setWarning(process.id, warnings.length > 0);

    // (":2" - the baths' levels and heating since 2026-11-28 - the zone popup's device panels)
    const unit = `${baths.map((b) => b.nodeId).join(",")}:3`;
    if (st.declared !== unit) {
      try {
        await apiClient.declareSeries(process.id, [
          { valueKey: "line.powerKw", name: "The line's electricity", unit: "kW", kind: "gauge", mode: "period", periodS: 300 },
          { valueKey: "line.rectifierA", name: "Rectifier - current", unit: "A", kind: "gauge", mode: "period", periodS: 60 },
          { valueKey: "line.rectifierV", name: "Rectifier - voltage", unit: "V", kind: "gauge", mode: "period", periodS: 60 },
          ...baths.map((b) => ({ valueKey: `line.bath.${b.nodeId}.tempC`, name: `${b.name} - temperature`, unit: "C", kind: "gauge", mode: "period", periodS: 300 })),
          ...baths.map((b) => ({ valueKey: `line.bath.${b.nodeId}.levelPct`, name: `${b.name} - level`, unit: "%", kind: "gauge", mode: "period", periodS: 300 })),
          { valueKey: "line.worker.activity", name: "Line worker - activity (2 work, 1 walk, 0 idle)", unit: "", kind: "state", mode: "change", maxIntervalS: 3600 },
          ...baths.map((b) => ({ valueKey: `line.bath.${b.nodeId}.heat`, name: `${b.name} - heating (1) / cooling (-1)`, unit: "", kind: "state", mode: "change", maxIntervalS: 3600 })),
        ]);
        st.declared = unit;
      } catch (err) {
        logger.warn({ processId: process.id, err }, "anodizing-line: failed to declare the series");
      }
    }
    // the cart's moments (the panel's cart plays them, 2026-11-23): a new bar's lift starting at the load station
    // (the parts leave the cart; known while the hoist is on that move), a finished bar's lowering done at the unload
    // station (the parts on the cart; known while it is carried there), the last ones
    const plan = hoistPlan(spec, st.line, now);
    const unloadSt = baths.length + 1;
    const liftUp = h.move?.from === 0 && h.move.bar === null ? plan.find((p) => p.state === "lift-up") : undefined;
    const lowered = h.move?.to === unloadSt ? plan.find((p) => p.state === "lift-down") : undefined;
    const cart = {
      loadAt: liftUp ? liftUp.endAt - spec.liftS * 1000 : null,
      // the bar is made as its lift ends (model.ts lineStep) - its lift's start; a manned line's - the parts taken
      // from the CNC's tray onto the cart (the machining's tray counts by it)
      lastLoadAt: spec.manned ? st.crew.lastFillAt : st.line.lastLoad ? st.line.lastLoad - spec.liftS * 1000 : null,
      unloadAt: lowered ? lowered.endAt : null,
      lastUnloadAt: st.line.lastUnload || null,
    };
    const values: Record<string, number> = { "line.powerKw": r(powerKw, 2), "line.rectifierA": r(st.rect.currentA, 0), "line.rectifierV": r(st.rect.voltageV, 2) };
    for (const b of bathView) {
      values[`line.bath.${b.nodeId}.tempC`] = b.tempC;
      values[`line.bath.${b.nodeId}.levelPct`] = b.levelPct;
      values[`line.bath.${b.nodeId}.heat`] = b.heating ? 1 : b.cooling ? -1 : 0;
    }
    if (spec.manned) values["line.worker.activity"] = ACTIVITY_CODE[activityOf(st.crew.worker, now)];
    await apiClient.setMetrics(process.id, {
      powerKw: r(powerKw, 2),
      // the baths' heat by the price now: the mode and the price's rank (null - no Energy Field)
      price: { mode, rank },
      coolingKw: r(coolingKw, 1),
      // the chiller's electricity within powerKw (a shop's sum with its own chiller takes it out)
      chillerKw: r(chillerKw, 2),
      // the electricity's parts (the consumption's popup, 2026-11-28 stage 5)
      powerParts: { heatersKw: r(heatersKw, 2), chillerKw: r(chillerKw, 2), rectifierKw: r(rectKw, 2), hoistKw: moving ? HOIST_KW : 0 },
      baths: bathView,
      // the level a warning starts under (the panel marks it on the baths' level gauges)
      lowLevelPct: LOW_LEVEL_PCT,
      hoist: {
        posMm: r(h.posMm, 0),
        state: h.state,
        carrying: h.carrying,
        // the station it heads for / stands at (0 - load, 1..n - the baths, n + 1 - unload)
        to: h.move?.to ?? null,
        from: h.move?.from ?? null,
        // the panel's moving hoist: the time left in this phase, the stations' pitch, a lift's time, the stations
        phaseLeftS: r(h.phaseLeftS, 1),
        // the move's timeline (ms; the panel plays it on its clock - model.ts hoistPlan), `at` - this update's time
        plan,
        at: now,
        // the bar of this move (lifted, carried, lowered; null - a new one from the load station, not yet taken)
        bar: h.move?.bar ?? null,
        pitchMm: spec.pitchMm,
        liftS: spec.liftS,
        stations: baths.length + 2,
      },
      cart,
      // the action panels: the last presses, the posts stopped (the panel lights the buttons); the line stopped
      buttons: { ...st.buttons, ahead: pressesAhead(st.crew.worker.effects, (e) => (e.kind === "press" ? e.unit : null)) },
      stopped,
      // a manned line's worker and cart: their plans, the places (m along the line from the load tray), the bars
      // put into the oven (its process queues them)
      crew: spec.manned
        ? {
            worker: personMetrics(st.crew.worker),
            // his time today by activity, s
            workerDay: st.workerDay,
            cart: personMetrics(st.crew.cart),
            places: { load: 0, cnc: r(crewSpec.cncM, 3), unload: r(((baths.length + 1) * spec.pitchMm) / 1000, 3), oven: r(((baths.length + 1) * spec.pitchMm) / 1000 + crewSpec.ovenM, 3) },
            ovenIn: st.crew.ovenIn,
            onCart: st.crew.onCart,
          }
        : null,
      rectifier: { on: st.rect.on, currentA: r(st.rect.currentA, 0), voltageV: r(st.rect.voltageV, 2), densityAdm2: r(st.rect.densityAdm2, 2), barId: inAnodize?.id ?? null },
      bars: st.line.bars.map((b) => {
        const bath = inBath(spec, b);
        const step = recipe[Math.min(recipe.length - 1, Math.max(0, b.step))];
        return {
          id: b.id,
          step: b.step,
          bath: bath ? baths[step.bath].name : null,
          // the load tray (hung, waiting for the hoist), the baths, the unload tray (waiting for the worker)
          station: b.step < 0 ? 0 : bath ? stationOf(step.bath) : baths.length + 1,
          elapsedMin: bath ? r((now - b.inSince) / 60_000, 1) : 0,
          needMin: bath ? step.minutes : 0,
          // the step's seconds left (the panel's step timer; 0 - done, waiting for the hoist)
          leftS: bath ? Math.max(0, r(step.minutes * 60 - (now - b.inSince) / 1000, 0)) : 0,
          // when it ends (ms) - the timer counts to it on the panel's clock, not from each update's arrival
          doneAt: bath ? Math.round(doneAt(spec, b)) : null,
          coatingUm: r(b.coatingUm, 1),
          carried: b.id === h.carrying,
          steps: recipe.length,
        };
      }),
      finished: finished.map((b) => ({ id: b.id, coatingUm: r(b.coatingUm, 1), ah: r(b.ah, 0) })),
      recent: st.recent,
      today: { date: st.today.date, bars: st.today.bars, parts: st.today.parts, kwh: r(st.today.kwh, 2), ah: r(st.today.ah, 0), busyS: Math.round(st.today.busyS ?? 0), idleParts: Math.round(st.today.idleParts ?? 0), idleOven: Math.round(st.today.idleOven ?? 0), idleOther: Math.round(st.today.idleOther ?? 0), onS: Math.round(st.today.onS ?? 0), busyMin: r((st.today.busyS ?? 0) / 60, 1), onMin: r((st.today.onS ?? 0) / 60, 1) },
      values,
    });
  });
}
