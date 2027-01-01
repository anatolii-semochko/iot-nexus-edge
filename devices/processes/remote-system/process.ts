/**
 * "remote-system" process kind (CORE Library package, docs/LINK.md): a system at another site that reports here. The API
 * takes its reports and keeps the queue of changes (apps/api/src/link/); this process watches the connection and turns
 * what the system says into messages - so the logs, the rights and the notifications of a remote site are the usual ones.
 *  - no report for `offlineAfterMin` - a warning; for `lostAfterHours` - an error;
 *  - the open warnings / errors of its objects - this process's own, named by the object. While there is no connection the
 *    last known ones stay: nobody can say they are over.
 */
import { wem } from "../../lib/wem.ts";

export const DEFAULTS = { offlineAfterMin: 10, lostAfterHours: 24 };
// asking the API more often than a system reports says nothing new
const POLL_MS = 10_000;

interface Status {
  receivedAt: string | null;
  reportedName: string | null;
  waitingChanges: number;
  objects: { key: string; name: string; state: string; issues: { type: string; code: string; text: string }[] }[];
}

/** The messages of a remote system by its last report. */
export function remoteMessages(status: Status, config: { offlineAfterMin?: number; lostAfterHours?: number }, now: number) {
  const errors: object[] = [];
  const warnings: object[] = [];
  const silentMin = status.receivedAt ? (now - Date.parse(status.receivedAt)) / 60_000 : null;
  const offline = silentMin !== null && silentMin >= (config.offlineAfterMin ?? DEFAULTS.offlineAfterMin);
  const lostH = config.lostAfterHours ?? DEFAULTS.lostAfterHours;
  if (offline && silentMin! >= lostH * 60) errors.push({ code: "lost", level: 1, ...wem("No connection for more than {{hours}} h", { hours: lostH }) });
  else if (offline) warnings.push({ code: "offline", level: 1, ...wem("No connection - the site works on by itself") });
  for (const o of status.objects)
    for (const i of o.issues) (i.type === "error" ? errors : warnings).push({ code: `${o.key}:${i.code}`.slice(0, 120), level: 1, ...wem("{{name}}: {{text}}", { name: o.name, text: i.text }) });
  return { offline, errors, warnings };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a Library package is loaded at run time by the orchestrator and imports nothing from it
export default function registerRemoteSystem(register: any, { apiClient }: any): void {
  const read = new Map<number, { at: number; status: Status }>();

  register("remote-system", async (process: any) => {
    const now = Date.now();
    let last = read.get(process.id);
    if (!last || now - last.at >= POLL_MS) {
      last = { at: now, status: (await apiClient.request(`/fleet/systems/${process.id}`)) as Status };
      read.set(process.id, last);
    }
    const { status } = last;
    const { offline, errors, warnings } = remoteMessages(status, process.config ?? {}, now);
    await apiClient.syncMessages(process.id, "error", errors);
    await apiClient.syncMessages(process.id, "warning", warnings);
    await apiClient.setCritical(process.id, errors.length > 0);
    await apiClient.setWarning(process.id, warnings.length > 0);
    await apiClient.setMetrics(process.id, {
      online: status.receivedAt !== null && !offline,
      receivedAt: status.receivedAt,
      reportedName: status.reportedName,
      waitingChanges: status.waitingChanges,
      objects: status.objects.map((o) => ({ key: o.key, name: o.name, state: o.state, issues: o.issues.length })),
    });
  });
}
