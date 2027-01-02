/**
 * "drying-oven" process kind - a batch drying / curing oven (CORE Library package devices/processes/
 * drying-oven/; the metal shop of the demo, iot AGENTS_TO_DO.md 2026-11-18, step 4): the oven (node type
 * `drying-oven` - its chamber temperature, its heaters, their power) after the anodizing line.
 *
 * Every `simulation.intervalSeconds` (default 10):
 *  1. the line's finished bars (its process `lineProcessId` - its `recent` list, newer than the last taken)
 *     queue at the oven by their own numbers;
 *  2. the oven (model.ts ovenTick): the queue loaded while there is room, the heaters by the set point's
 *     band, the drying counted while the chamber is hot, the dried batches out (to QC - counted);
 *  3. a simulated oven gets its readings from the model (the temperature - to its probe when it has one, the
 *     heaters' power); a physical
 *     one is read and only its heaters are written (AUTO);
 *     `oven.control: "plc"` (2026-12-18, the Modbus plan's stage 4) - the oven has its own controller: the
 *     process writes only the set point (`devices.setpoint`, AUTO) and takes the heater's state from it
 *     (`devices.heater`, read) with its over-temperature trip (`devices.trip`); the PLC does the band and the
 *     interlock - the model keeps only the chamber's physics;
 *  5. a manned line (its metrics' `crew`, 2026-11-26 - the automation waits for a person): a batch comes in as
 *     the line's worker puts it in (`crew.ovenIn` - the door closed by `closedAt`); the drying counts only with
 *     the door closed; `unloadProcessId` - the process whose person takes the dried batches out (its metrics'
 *     `ovenOut` - their ids): they wait in the chamber, the door closed (opened as he takes them), till then (none - out at once);
 *  4. today's account (the batches, the kWh), WEM (the chamber off its band while drying, a queue waiting
 *     too long), metrics (the panel), series `oven.*`.
 */
import { isStopped, newButtons, pressCommands, resetStale, type Buttons } from "../../lib/buttons.ts";
import { localParts } from "../../lib/localTime.ts";
import { wem } from "../../lib/wem.ts";
import { ovenStep, ovenTick, takeOut, type Oven, type OvenSpec } from "./model.ts";

const DEFAULT_INTERVAL_S = 10;
const OFF_BAND_K = 8;
const QUEUE_WARN = 3;
// a stop (its red button) nobody cleared - the worker clears it after this, min (the config's `buttons.resetMin`)
// a batch put in - the door open at least this long after the oven saw it (the parts seen in before it closes)
const SEEN_IN_MS = 1500;

// the line worker's plan (lib/person.ts Seg): a stay at the oven
const atOven = (x: any) => x?.from === "oven" && x?.to === "oven";
/** The end of his load at the oven from its cart-faced segment `k`: the stays turned to the cart, then his turn to
 * the oven and the door's close (the two oven-faced stays after them - crew.ts; his button press not counted). */
function loadEnd(plan: any[], k: number): number {
  let end = plan[k].t1;
  let oven = 0;
  for (let j = k + 1; j < plan.length && oven < 2; j++) {
    const y = plan[j];
    if (!atOven(y) || (y.face !== "cart" && y.face !== "oven")) break;
    if (y.face === "oven") oven++;
    end = y.t1;
  }
  return end;
}
const RESET_MIN = 3;

const DEFAULTS: OvenSpec = {
  setpointC: 82,
  tolC: 4,
  heaterKw: 18,
  capacityKwhK: 0.12,
  lossKwK: 0.09,
  doorLossKwh: 0.6,
  partsKwh: 1.2,
  dryMin: 20,
  capacity: 2,
  readyBelowK: 6,
  ambientC: 18,
  recoverMin: 15,
};

interface OvenConfig {
  timeZone?: string;
  lineProcessId?: number;
  unloadProcessId?: number;
  buttons?: { resetMin?: number };
  oven?: Partial<OvenSpec> & {
    nodeId?: number;
    // "process" (default) - the band here, the heater written; "plc" - the oven's own controller does it
    control?: "process" | "plc";
    // `probe` - the chamber's probe on its own I/O (2026-12-21, iot PLAN_SIMULATION.md stage 4): the model gives
    // the probe its temperature and the oven's PLC reads it, as on a real oven; `temperature` - what Rasbora
    // reads (the PLC's). Without a probe the model's temperature goes to `temperature` itself.
    devices?: { temperature?: number; probe?: number; heater?: number; power?: number; setpoint?: number; trip?: number };
  };
  simulation?: { intervalSeconds?: number };
}

const r = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export default function registerDryingOven(register: any, { apiClient, logger, stepDue, tickIntervalMs }: any): void {
  const systemTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const states = new Map<
    number,
    { lastRun: number; oven: Oven; takenAt: number; closeAt: number; offSince?: number | null; manned: boolean; today: { date: string; batches: number; kwh: number; dryS?: number; onS?: number; waitS?: number; loadS?: number; idleS?: number }; declared: boolean; dried: { id: string; at: number }[]; buttons: Buttons }
  >();

  register("drying-oven", async (process: any) => {
    const now = Date.now();
    const config: OvenConfig = process.config ?? {};
    const intervalMs = Math.max(tickIntervalMs, (config.simulation?.intervalSeconds ?? DEFAULT_INTERVAL_S) * 1000); // no step comes more often than the tick
    let st = states.get(process.id);
    if (st && !stepDue(process.id, intervalMs, st.lastRun, now)) return;
    const local = localParts(now, config.timeZone || systemTimeZone);
    const { nodeId, devices = {}, control = "process", ...given } = config.oven ?? {};
    const plc = control === "plc";
    const spec: OvenSpec = { ...DEFAULTS, ...given };
    if (!st) {
      const m = process.metrics ?? {};
      st = {
        lastRun: 0,
        // the batches and the line's count survive a restart (the last metrics)
        oven: {
          tempC: Number.isFinite(m.tempC) ? m.tempC : spec.setpointC,
          heating: false,
          drying: (m.drying ?? [])
            .filter((b: any) => typeof b.id === "string")
            .map((b: any) => ({ id: b.id, dryS: Math.max(0, spec.dryMin - (Number(b.leftMin) || 0)) * 60, inSince: now })),
          queue: (m.queue ?? []).filter((id: unknown) => typeof id === "string"),
          out: (m.out ?? []).filter((id: unknown) => typeof id === "string").map((id: string) => ({ id, dryS: spec.dryMin * 60, inSince: now })),
        },
        // the newest line's bar taken (its finishing time) - a fresh oven takes only the bars finished from now
        takenAt: Number.isFinite(m.takenAt) ? m.takenAt : now,
        // the door closed after the last load by then
        closeAt: 0,
        manned: false,
        today: m.today?.date === local.date ? m.today : { date: local.date, batches: 0, kwh: 0 },
        declared: false,
        // the last dried batches (QC takes them from here)
        dried: Array.isArray(m.dried) ? m.dried.slice(-12) : [],
        // the action panel (lib/buttons.ts; its green pressed by the line's worker - the line's metrics)
        buttons: newButtons(m.buttons),
      };
      states.set(process.id, st);
    }
    const seconds = st.lastRun ? Math.min(intervalMs * 3, now - st.lastRun) / 1000 : intervalMs / 1000;
    st.lastRun = now;
    if (st.today.date !== local.date) {
      st.today = { date: local.date, batches: 0, kwh: 0 };
    }

    // 1. the line's finished bars
    const processes = config.lineProcessId || config.unloadProcessId ? await apiClient.listProcesses() : [];
    const line = processes.find((p: any) => p.id === config.lineProcessId);
    // the bars by the line's own numbers (its `recent` - each finished bar with its time; a manned line's - its
    // worker's `crew.ovenIn`, each put in)
    const crew = line?.metrics?.crew;
    if (crew && !st.manned) {
      // the line became manned: the batches queued the old way dropped - the worker brings each one in
      st.oven.queue = [];
      st.manned = true;
    }
    for (const b of (crew ? crew.ovenIn : line?.metrics?.recent) ?? []) {
      if (typeof b?.id !== "string" || !(b.at > st.takenAt)) continue;
      st.oven.queue.push(b.id);
      st.takenAt = b.at;
      // the door closes by his time - and not before the parts were seen in (this step's news; 2026-11-30)
      if (Number.isFinite(b.closedAt)) st.closeAt = Math.max(st.closeAt, b.closedAt, now + SEEN_IN_MS);
    }
    // the person taking the dried batches out
    const unloader = processes.find((p: any) => p.id === config.unloadProcessId)?.metrics;
    const hold = !!config.unloadProcessId;
    const outIds: string[] = Array.isArray(unloader?.ovenOut) ? unloader.ovenOut.map((x: any) => x?.id).filter((x: any) => typeof x === "string") : [];
    const taken = hold ? takeOut(st.oven, outIds) : [];

    // the physical oven's reading
    const simulated = nodeId !== undefined && (await apiClient.listNodes()).some((n: any) => n.id === nodeId && n.simulated === true);
    if (!simulated && typeof devices.temperature === "number") {
      const { values } = await apiClient.getDeviceValues([devices.temperature]);
      const v = values?.[devices.temperature];
      const t = v && v.source !== "error" ? Number(v.value) : NaN;
      if (Number.isFinite(t)) st.oven.tempC = t;
    }

    // the oven's own controller (a PLC): the heater as it switched it, its trip; no answer - the heater taken as off
    let plcState: { heater: boolean; trip: boolean; ok: boolean } | null = null;
    if (plc) {
      const ids = [devices.heater, devices.trip].filter((x): x is number => typeof x === "number");
      const { values } = ids.length ? await apiClient.getDeviceValues(ids) : { values: {} as Record<number, any> };
      const read = (id?: number) => {
        const v = typeof id === "number" ? values?.[id] : undefined;
        return v && v.source !== "error" && typeof v.value === "boolean" ? (v.value as boolean) : null;
      };
      const heater = read(devices.heater);
      const trip = read(devices.trip);
      plcState = { heater: heater === true, trip: trip === true, ok: heater !== null };
    }

    // 2. the oven
    // the door (2026-11-30, the user: the chamber keeps its heat - the door opened only to load or unload): open
    // while the line's worker loads (till its close) and while the person takes the dried batches out (at the oven,
    // turned to it - within this step); closed else, empty or with a dried batch waiting
    // the action panel: a person's presses, a stop left too long cleared; stopped - the drying held
    await pressCommands(apiClient, process, st.buttons, ["oven"], now);
    resetStale(st.buttons, now, config.buttons?.resetMin ?? RESET_MIN);
    const stopped = isStopped(st.buttons, "oven");
    const unloading = (unloader?.packer?.plan ?? []).some(
      (x: any) => x?.from === "oven" && x.to === "oven" && x.face === "oven" && x.t0 <= now && x.t1 >= now - seconds * 1000,
    );
    // the line's worker by the oven with the cart: the door open for him from his coming (turned to the cart) till he
    // closed it (his turn to the oven and the close after it) - one opening, whatever step his `ovenIn` reaches here
    // (2026-11-30, the user: the door opened twice)
    const plan: any[] = Array.isArray(crew?.worker?.plan) ? crew.worker.plan : [];
    const loading = plan.some(
      (x, k) => atOven(x) && x.face === "cart" && x.t0 <= now && loadEnd(plan, k) >= now - seconds * 1000,
    );
    const doorOpen = now < st.closeAt || loading || unloading || taken.length > 0;
    const doorClosed = !doorOpen;
    const done = [...ovenTick(spec, st.oven, now, seconds, doorClosed && !stopped, hold, plcState?.heater), ...taken];
    // the door opened to take the dried batches out - the hot air out
    if (taken.length) st.oven.tempC = ovenStep(spec, st.oven.tempC, 0, false, spec.doorLossKwh);
    for (const b of done) st.dried.push({ id: b.id, at: now });
    st.dried = st.dried.slice(-12);
    st.today.batches += done.length;
    // the efficiency's utilisation - drying (a batch in it) over its running time today
    st.today.onS = (st.today.onS ?? 0) + seconds;
    // (stage 3, 2026-11-28) drying behind the closed door; else a dried batch waits for the packer, a batch being
    // loaded (the door open), empty
    const busy = st.oven.drying.length > 0 && doorClosed && !stopped ? "dryS" : st.oven.out?.length ? "waitS" : st.oven.drying.length || st.oven.queue.length ? "loadS" : "idleS";
    st.today[busy] = (st.today[busy] ?? 0) + seconds;
    const powerKw = st.oven.heating ? spec.heaterKw : 0;
    st.today.kwh += (powerKw * seconds) / 3600;

    // 3. readings and the heaters
    const writes: { id: number; value: unknown }[] = [];
    if (simulated) {
      const sensed = typeof devices.probe === "number" ? devices.probe : devices.temperature;
      if (typeof sensed === "number") writes.push({ id: sensed, value: r(st.oven.tempC, 1) });
      if (typeof devices.power === "number") writes.push({ id: devices.power, value: r(powerKw, 2) });
    }
    await Promise.allSettled([
      writes.length ? apiClient.simulateDevices(writes) : Promise.resolve(),
      // the heater - written here, or the set point to the oven's PLC, which switches the heater itself
      plc
        ? typeof devices.setpoint === "number"
          ? apiClient.setDeviceAuto(devices.setpoint, spec.setpointC)
          : Promise.resolve()
        : typeof devices.heater === "number"
          ? apiClient.setDeviceAuto(devices.heater, st.oven.heating)
          : Promise.resolve(),
    ]);

    // 4. WEM, metrics, series
    const warnings: any[] = [];
    // off its band while drying - a fault only once its recovery's time is over (a load's dip is normal)
    const offBand = st.oven.drying.length > 0 && Math.abs(st.oven.tempC - spec.setpointC) > OFF_BAND_K;
    st.offSince = offBand ? (st.offSince ?? now) : null;
    const tempFault = offBand && now - (st.offSince ?? now) >= (spec.recoverMin ?? 15) * 60_000;
    if (tempFault)
      warnings.push({ code: "off_band", level: 1, ...wem("The oven at {{tempC}} C while drying - its set point {{setC}} C", { tempC: r(st.oven.tempC, 1), setC: spec.setpointC }) });
    if (st.oven.queue.length >= QUEUE_WARN)
      warnings.push({ code: "queue", level: 1, ...wem("{{n}} batches wait at the oven", { n: st.oven.queue.length }) });
    if (stopped) warnings.push({ code: "oven_stop", level: 2, ...wem("The oven - an alarm stop (its red button), waits for the green one") });
    if (plcState && !plcState.ok) warnings.push({ code: "plc_lost", level: 2, ...wem("The oven's PLC does not answer - the heater taken as off") });
    if (plcState?.trip)
      warnings.push({ code: "plc_trip", level: 2, ...wem("The oven's PLC tripped on over-temperature at {{tempC}} C - the heater held off", { tempC: r(st.oven.tempC, 1) }) });
    await apiClient.syncMessages(process.id, "warning", warnings);
    await apiClient.setWarning(process.id, warnings.length > 0);
    if (!st.declared) {
      try {
        await apiClient.declareSeries(process.id, [
          { valueKey: "oven.tempC", name: "Oven - temperature", unit: "C", kind: "gauge", mode: "period", periodS: 300 },
          { valueKey: "oven.powerKw", name: "Oven - electricity", unit: "kW", kind: "gauge", mode: "period", periodS: 300 },
        ]);
        st.declared = true;
      } catch (err) {
        logger.warn({ processId: process.id, err }, "drying-oven: failed to declare the series");
      }
    }
    await apiClient.setMetrics(process.id, {
      tempC: r(st.oven.tempC, 1),
      setC: spec.setpointC,
      heating: st.oven.heating,
      // who switches the heater: the process, or the oven's PLC (its answer, its trip)
      control,
      ...(plcState ? { plc: plcState } : {}),
      // off its band longer than its recovery (the panel's red lamp)
      tempFault,
      // the action panel's presses and stop (the panel lights the buttons)
      buttons: st.buttons,
      stopped,
      powerKw: r(powerKw, 2),
      drying: st.oven.drying.map((b) => ({ id: b.id, leftMin: r(Math.max(0, spec.dryMin - b.dryS / 60), 1), dryMin: spec.dryMin })),
      // the door (the panel's), the dried batches waiting for the person; the drying's end (ms - the panel's timer:
      // the first batch's, while it counts)
      door: doorClosed ? "closed" : "open",
      out: (st.oven.out ?? []).map((b) => b.id),
      endAt: doorClosed && !stopped && st.oven.drying.length ? Math.round(now + Math.max(0, spec.dryMin * 60 - Math.max(...st.oven.drying.map((b) => b.dryS))) * 1000) : null,
      dryS: spec.dryMin * 60,
      // the parts in the chamber (each batch a bar's)
      batches: st.oven.drying.length + (st.oven.out?.length ?? 0),
      queue: st.oven.queue,
      capacity: spec.capacity,
      takenAt: st.takenAt,
      dried: st.dried,
      today: {
        date: st.today.date,
        batches: st.today.batches,
        kwh: r(st.today.kwh, 2),
        dryS: Math.round(st.today.dryS ?? 0),
        waitS: Math.round(st.today.waitS ?? 0),
        loadS: Math.round(st.today.loadS ?? 0),
        idleS: Math.round(st.today.idleS ?? 0),
        onS: Math.round(st.today.onS ?? 0),
        dryMin: r((st.today.dryS ?? 0) / 60, 1),
        onMin: r((st.today.onS ?? 0) / 60, 1),
      },
      values: { "oven.tempC": r(st.oven.tempC, 1), "oven.powerKw": r(powerKw, 2) },
    });
  });
}
