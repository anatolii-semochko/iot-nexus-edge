import { pool } from "../db.js";
import { logger } from "../logger.js";
import { linkKinds, localObjects } from "./objects.js";
import { remoteSystems } from "./remote.js";
import { taskDone } from "./rules.js";

// The works people took (object_tasks). Nobody marks one done: the object says so itself - the work leaves its list or is
// due much later than when it was taken (a cartridge replaced, a bottle filled, a test entered), wherever it was done.

const CHECK_MS = 60_000;

async function closeDone(): Promise<void> {
  const { rows } = await pool.query<{ id: number; process_id: number; object_key: string; task_id: string; days: number | null }>(
    "SELECT id, process_id, object_key, task_id, days FROM object_tasks WHERE done_at IS NULL",
  );
  if (rows.length === 0) return;
  const local = (await Promise.all(linkKinds().map((k) => localObjects(k)))).flat();
  const remote = await remoteSystems();
  for (const r of rows) {
    const object = r.object_key ? remote.get(r.process_id)?.report?.objects.find((o) => o.key === r.object_key) : local.find((o) => o.processId === r.process_id);
    // an object not seen now says nothing about its works
    if (object && taskDone(r.days, object.tasks.find((t) => t.id === r.task_id))) await pool.query("UPDATE object_tasks SET done_at = now() WHERE id = $1", [r.id]);
  }
}

export function startTaskWatch(): void {
  setInterval(() => void closeDone().catch((err) => logger.warn({ err }, "the taken works were not checked")), CHECK_MS);
}
