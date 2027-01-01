import { LINK_VERSION, type LinkChange, type LinkData, type LinkObject, type LinkReport, type LinkTask } from "./types.js";

// The link's rules without the database: what a report must be, settings on their way, when a taken work is done.

const MAX_OBJECTS = 100;
const LATER_DAYS = 2;

const isObject = (o: unknown): o is LinkObject => {
  const x = o as Partial<LinkObject> | null;
  return (
    !!x &&
    typeof x.key === "string" &&
    typeof x.kind === "string" &&
    typeof x.name === "string" &&
    ["ok", "warning", "error"].includes(x.state as string) &&
    [x.values, x.issues, x.tasks, x.forecasts].every(Array.isArray) &&
    (!x.data || (Array.isArray(x.data.nodes) && Array.isArray(x.data.processes)))
  );
};

/** What is wrong with a report (null - nothing). */
export function reportProblem(body: unknown): string | null {
  const r = body as Partial<LinkReport> | null;
  if (!r || r.version !== LINK_VERSION) return `version ${LINK_VERSION} is expected`;
  if (!Array.isArray(r.objects) || !Array.isArray(r.results)) return "objects and results are lists";
  if (r.objects.length > MAX_OBJECTS) return `${MAX_OBJECTS} objects at most`;
  const bad = r.objects.findIndex((o) => !isObject(o));
  return bad >= 0 ? `objects[${bad}] is not an object of the interface` : null;
}

/** A remote object's state with the settings still on their way there - what a person set is what they see. */
export function withWaiting(data: LinkData | null | undefined, changes: { remote_process: number; operation: string; payload: LinkChange["payload"]; status: string }[]): LinkData | null {
  if (!data) return null;
  const open = changes.filter((c) => c.operation === "config" && (c.status === "waiting" || c.status === "sent"));
  return {
    ...data,
    processes: data.processes.map((p) => ({ ...p, config: Object.assign({}, p.config, ...open.filter((c) => c.remote_process === p.id).map((c) => c.payload.sections)) })),
  };
}

/** A taken work is done: it isn't in the list any more, or it is due much later than when it was taken. */
export function taskDone(takenDays: number | null, now: LinkTask | undefined): boolean {
  if (!now) return true;
  return takenDays !== null && now.days !== null && now.days > takenDays + LATER_DAYS;
}
