/**
 * machining - the blanks and the CNC machining's models (pure; the metal shop, iot AGENTS_TO_DO.md
 * 2026-11-19, step 7):
 *  - the saw cuts the bar stock into blanks for the machine with the fewest in its buffer (its job's
 *    material, its blank's length plus the kerf), one blank per `cutS`;
 *  - each CNC machine runs its jobs in turn: a setup, then one part per cycle while it has blanks (idle
 *    without them), the tool's life counted - spent, an alarm for the tool's change; the job's quantity
 *    done - the next job;
 *  - the operator (2026-11-26, the user - the automation waits for a person's operation): a cycle's end - the
 *    machine waits (`wait`, its door open, the part inside) till the operator takes the part out and puts a
 *    blank in (`load`), the next cycle starts then; idle with blanks in its bin - waits for the operator too; a
 *    setup or a tool's change runs only while the operator attends it (`attended`); operator.ts plans him;
 *  - the shift: off it the machines and the saw stop; the stock under its minimum - delivered at the next
 *    shift's start;
 *  - OEE: the availability (the cycles' time over the shift's time) x the performance (the parts' norm cycles over
 *    the cycles' time - 2026-11-28, was a constant 0.95) x the quality.
 */

export interface Material {
  key: string;
  name: string;
  stockM: number;
  minM: number;
  lotM: number; // one delivery
}

export interface Job {
  program: string;
  part: string;
  material: string; // Material.key
  blankMm: number;
  qty: number;
  cycleS: number;
  setupMin: number;
}

// wait - for the operator (a part to take out, a blank to put in); load - the operator at it, swapping
export type MachineState = "setup" | "run" | "idle" | "alarm" | "off" | "wait" | "load";

export interface Machine {
  name: string;
  state: MachineState;
  job: number; // index into the jobs
  done: number;
  blanks: number;
  cycleLeftS: number;
  setupLeftS: number;
  alarmLeftS: number;
  toolLeftMin: number;
  runS: number; // today, in cycle
  plannedS: number; // today, on the shift
  parts: number; // today
  idealS: number; // today, the parts' norm cycles (the performance's numerator)
  stateS?: Record<string, number>; // today, on the shift, by state (the utilisation's)
  hasPart: boolean; // a finished part inside
  next: "run" | "setup" | "alarm"; // after the part is taken out
  attended: boolean; // the operator at its setup / tool's change
  served: boolean; // the operator's task on it planned
  waitS: number; // waiting for the operator since its last service, s
  stopped?: boolean; // its red button pressed (lib/buttons.ts): frozen where it is till the green one
}

export interface Saw {
  cutting: string | null; // the machine the blank is for
  cutLeftS: number;
  cuts: number; // today
}

export interface ShopSpec {
  cutS: number;
  kerfMm: number;
  bufferMax: number;
  toolLifeMin: number;
  toolChangeMin: number;
}

/** The blank's metres of stock (its length and the kerf). */
const blankM = (spec: ShopSpec, job: Job) => (job.blankMm + spec.kerfMm) / 1000;

/** The saw over `seconds`: a blank done goes to its machine; idle - the next one for the neediest machine. */
export function sawStep(spec: ShopSpec, saw: Saw, machines: Machine[], jobs: Job[], stock: Material[], seconds: number, onShift: boolean) {
  if (!onShift) {
    saw.cutting = null;
    return;
  }
  if (saw.cutting) {
    // a cut's time left no longer than the configured one (the config shortened mid-cut)
    saw.cutLeftS = Math.min(saw.cutLeftS, spec.cutS) - seconds;
    if (saw.cutLeftS > 0) return;
    const m = machines.find((x) => x.name === saw.cutting);
    if (m) m.blanks += 1;
    saw.cuts += 1;
    saw.cutting = null;
  }
  const needy = machines
    .filter((m) => m.state !== "off" && m.blanks < spec.bufferMax)
    .filter((m) => {
      const job = jobs[m.job];
      const mat = stock.find((s) => s.key === job?.material);
      return job && mat && mat.stockM >= blankM(spec, job) && m.blanks < job.qty - m.done;
    })
    .sort((a, z) => a.blanks - z.blanks)[0];
  if (!needy) return;
  const job = jobs[needy.job];
  const mat = stock.find((s) => s.key === job.material)!;
  mat.stockM = Math.round((mat.stockM - blankM(spec, job)) * 1000) / 1000;
  saw.cutting = needy.name;
  saw.cutLeftS = spec.cutS;
}

/** One machine over `seconds`; returns the parts finished (still inside - the operator takes them out). */
export function machineStep(spec: ShopSpec, m: Machine, jobs: Job[], seconds: number, onShift: boolean): number {
  if (!onShift) {
    if (m.state !== "off") m.state = "off";
    m.attended = false;
    return 0;
  }
  m.plannedS += seconds;
  if (m.stopped) return 0;
  if (m.state === "off" || m.state === "load") m.state = m.hasPart ? "wait" : m.setupLeftS > 0 ? "setup" : "idle";
  const job = jobs[m.job];
  if (!job) return 0;
  // the times left no longer than the configured ones (the config shortened mid-step - the demo's fast mode)
  m.setupLeftS = Math.min(m.setupLeftS, job.setupMin * 60);
  m.cycleLeftS = Math.min(m.cycleLeftS, job.cycleS);
  m.alarmLeftS = Math.min(m.alarmLeftS, spec.toolChangeMin * 60);
  if (m.state === "setup" || m.state === "alarm") {
    // only while the operator attends it
    if (!m.attended) {
      m.waitS += seconds;
      return 0;
    }
    if (m.state === "setup") m.setupLeftS -= seconds;
    else m.alarmLeftS -= seconds;
    if ((m.state === "setup" ? m.setupLeftS : m.alarmLeftS) > 0) return 0;
    if (m.state === "alarm") m.toolLeftMin = spec.toolLifeMin;
    m.attended = false;
    m.next = "run";
    m.state = m.blanks > 0 ? "wait" : "idle";
    m.waitS = 0;
    return 0;
  }
  if (m.state === "idle") {
    // a blank in its bin - the operator to put it in
    if (m.blanks > 0 && m.next === "run") m.state = "wait";
    return 0;
  }
  if (m.state === "wait") {
    m.waitS += seconds;
    return 0;
  }
  // run
  m.runS += seconds;
  m.cycleLeftS -= seconds;
  if (m.cycleLeftS > 0) return 0;
  m.done += 1;
  m.parts += 1;
  m.idealS += job.cycleS;
  m.toolLeftMin -= job.cycleS / 60;
  m.hasPart = true;
  m.state = "wait";
  m.waitS = 0;
  if (m.done >= job.qty) {
    m.job = (m.job + 1) % jobs.length;
    m.done = 0;
    m.blanks = 0;
    m.next = "setup";
    m.setupLeftS = (jobs[m.job]?.setupMin ?? 0) * 60;
  } else if (m.toolLeftMin <= 0) {
    m.next = "alarm";
    m.alarmLeftS = spec.toolChangeMin * 60;
  } else m.next = "run";
  return 1;
}

/** The operator's work on a machine (operator.ts - its effects at their times): the blank he took from its bin
 * (`blankTaken`) put in, the cycle started `elapsedS` ago (the step's clock went on meanwhile). */
export function blankTaken(m: Machine) {
  m.blanks = Math.max(0, m.blanks - 1);
}

export function machineStart(m: Machine, jobs: Job[], elapsedS: number) {
  const job = jobs[m.job];
  m.hasPart = false;
  m.served = false;
  m.waitS = 0;
  if (!job) {
    m.state = "idle";
    return;
  }
  m.state = "run";
  m.cycleLeftS = job.cycleS - elapsedS;
  m.runS += Math.min(elapsedS, job.cycleS);
}

/** The finished part taken out (no blank put in): the setup / the tool's change waits for the operator, or idle. */
export function machineUnload(m: Machine) {
  m.hasPart = false;
  m.served = false;
  m.waitS = 0;
  m.state = m.next === "setup" ? "setup" : m.next === "alarm" ? "alarm" : m.blanks > 0 ? "wait" : "idle";
}

/** The operator at the machine's setup / tool's change from `elapsedS` ago. */
export function machineAttend(m: Machine, elapsedS: number) {
  m.attended = true;
  m.served = false;
  m.waitS = 0;
  if (m.state === "setup") m.setupLeftS -= elapsedS;
  if (m.state === "alarm") m.alarmLeftS -= elapsedS;
}

/** The machine needs the operator now: a part to take out or a blank to put in, a setup / a tool's change. */
export const needsOperator = (m: Machine) =>
  !m.served &&
  !m.stopped &&
  ((m.state === "wait" && (m.hasPart || m.blanks > 0)) || ((m.state === "setup" || m.state === "alarm") && !m.attended));

/** The deliveries at a shift's start: each material under its minimum gets its lot. */
export function deliver(stock: Material[]): string[] {
  const got: string[] = [];
  for (const s of stock)
    if (s.stockM < s.minM) {
      s.stockM = Math.round((s.stockM + s.lotM) * 1000) / 1000;
      got.push(s.key);
    }
  return got;
}

/** A machine's OEE today and its factors (0..1): the availability (in cycle over on the shift), the performance
 * (the parts' norm cycles over in cycle), the quality (QC's passed share). */
export function oeeOf(m: Machine, quality: number) {
  const availability = m.plannedS > 0 ? Math.min(1, m.runS / m.plannedS) : 0;
  const performance = m.runS > 0 ? Math.min(1, (m.idealS ?? 0) / m.runS) : 0;
  return { availability, performance, quality, oee: availability * performance * quality };
}

/** A machine's OEE today (0..1). */
export const oee = (m: Machine, quality: number) => oeeOf(m, quality).oee;
