import { readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { apiClient } from "./apiClient.js";
import { determineAlarmPlan } from "./alarmPolicy.js";
import { onEntityChange } from "./changeEvents.js";
import { compute } from "./compute.js";
import { repeatUntilNextTurn } from "./keepAlive.js";
import { stepDue } from "./schedule.js";
import { cachedRead } from "./shared.js";
import { wem, type MessageParams } from "./messageText.js";
import { setKindPackage } from "./kindPackages.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { processRegistry, type ProcessHooks, type ProcessRunner } from "./processRegistry.js";
import { TICK_INTERVAL_MS } from "./tickInterval.js";
import { tickProcesses } from "./tickProcesses.js";
import { driveSoundOutput, silenceSoundOutput } from "./soundOutput.js";

/**
 * Extension points (AGENTS_TO_DO.md 2026-07-29) - a target project's own
 * process kind, loaded from EXTRA_PROCESS_PLUGINS_DIR (env, a mounted
 * directory - unset here, nothing to scan for this repo's own
 * docker-compose). Same mechanism as apps/api's apiPlugins.ts: Node 22
 * strips TypeScript types natively, so a plugin authored as plain typed
 * TS can be dynamic-imported directly, no build step.
 *
 * Unlike apiPlugins.ts's Fastify plugins (which receive the shared `app`
 * instance as their only argument), a process plugin's default export
 * receives `register` and a small context object as plain function
 * arguments - deliberately NOT importing anything from
 * "@rasbora/orchestrator" itself. This avoids relying on Node module
 * resolution finding that package from an arbitrary mounted file path
 * (which would need a workaround like a self-referencing node_modules
 * symlink) - passing dependencies in as parameters, the same way
 * apiPlugins.ts's `app` argument already does, sidesteps the problem
 * entirely. No separate npm package/Dockerfile needed on the target
 * project's side (a real npm `file:` dependency on
 * "@rasbora/orchestrator" - processRegistry's own export, section 31 -
 * remains possible for a target project that specifically wants tighter
 * integration, just isn't what this loader requires).
 *
 * `determineAlarmPlan`/`driveSoundOutput`/`silenceSoundOutput` joined
 * `apiClient`/`logger` here (AGENTS_TO_DO.md, 2026-08-02) once a sound-
 * output process kind (Active Zummer, then Alarm Annunciator) needed to
 * move out of this repo entirely - a plugin's own alarm condition is
 * always project-specific (which processes/groups matter), but the
 * beep-pattern/burst-timer engine itself isn't, so it's injected the
 * same zero-import way rather than either duplicated per plugin or
 * exposed via a package.json `exports` entry (which wouldn't actually
 * resolve for a bind-mounted plugin file outside the pnpm workspace
 * anyway - confirmed live, no `node_modules/@rasbora` symlink exists
 * for code mounted at EXTRA_PROCESS_PLUGINS_DIR).
 */

interface ProcessPluginContext {
  apiClient: typeof apiClient;
  logger: typeof logger;
  determineAlarmPlan: typeof determineAlarmPlan;
  driveSoundOutput: typeof driveSoundOutput;
  silenceSoundOutput: typeof silenceSoundOutput;
  // change events (changeEvents.ts): a plugin drops its caches by them
  onEntityChange: typeof onEntityChange;
  // this tick's process list, with live metrics (tickProcesses.ts) - not a
  // second GET /processes
  tickProcesses: typeof tickProcesses;
  // a periodic part of a runner (a simulation's step): whether it is due -
  // once per interval, at the process's own place in it (schedule.ts)
  stepDue: typeof stepDue;
  // the tick's period, ms (.env ORCHESTRATOR_TICK_INTERVAL_MS) - a runner never assumes a second between its turns
  tickIntervalMs: number;
  // a sign of life a device expects more often than a long tick comes (keepAlive.ts): sent now and repeated
  // every `everyMs` until the process's next turn
  keepAlive: (key: string, everyMs: number, send: () => Promise<unknown>) => Promise<void>;
  // a pure CPU-heavy computation off the main thread (compute.ts):
  // compute(new URL("./module.ts", import.meta.url).href, "export", [args])
  compute: typeof compute;
  // a reference read kept until one of its tables changes (shared.ts):
  // cachedRead(key, ["table", ...], () => apiClient.request(...))
  cachedRead: typeof cachedRead;
  // a message's English text and its template for the UI's language (messageText.ts) - the package's
  // translations by its folder: { code, level, ...wem("{{name}}: frost risk", { name }) }
  wem: (template: string, params?: MessageParams) => ReturnType<typeof wem>;
}

// `hooks` (AGENTS.md section 80) is optional - a plugin that only has a
// tick runner keeps calling register(kind, runner) exactly as before.
type ProcessPluginModule = (
  register: (kind: string, runner: ProcessRunner, hooks?: ProcessHooks) => void,
  ctx: ProcessPluginContext,
) => void;

async function findProcessPluginFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }

  const files: string[] = [];
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findProcessPluginFiles(entryPath)));
    } else if (entry.isFile() && entry.name === "process.ts") {
      files.push(entryPath);
    }
  }
  return files;
}

export async function loadProcessPlugins(): Promise<void> {
  // The target project's own roots first - the LAST listed first (the most
  // specific project: the demo before the aquarium it is built on) - then
  // the CORE Library (devices/processes/, AGENTS.md section 82). An earlier
  // source OVERRIDES a kind of the same name in a later one - that copy is
  // skipped with a warning - so a project can carry its own version of a
  // Library (or a dependency's) kind without the orchestrator failing to
  // start. A kind registered twice within the same source is still a hard
  // error (processRegistry.register).
  const sources = [...config.processPlugins.extraDirs].reverse().concat([{ label: "library", dir: config.processPlugins.builtinDevicesDir }]);

  const registeredBy = new Map<string, string>();
  for (const source of sources) {
    for (const file of await findProcessPluginFiles(source.dir)) {
      const mod = (await import(pathToFileURL(file).href)) as { default?: ProcessPluginModule };
      if (typeof mod.default !== "function") {
        throw new Error(`${file}: process.ts must have a default export (function(register, ctx) {...})`);
      }
      logger.info({ source: source.label, file }, "registering process plugin");
      mod.default(
        (kind, runner, hooks) => {
          const owner = registeredBy.get(kind);
          // registered by an earlier (more specific) source - this copy is overridden
          if (owner !== undefined && owner !== source.label) {
            logger.warn({ kind, file, by: owner }, "process kind overridden by a more specific source - this copy skipped");
            return;
          }
          processRegistry.register(kind, runner, hooks);
          registeredBy.set(kind, source.label);
          setKindPackage(kind, path.basename(path.dirname(file)));
        },
        {
          apiClient,
          logger,
          determineAlarmPlan,
          driveSoundOutput,
          silenceSoundOutput,
          onEntityChange,
          tickProcesses,
          // a step no longer than the tick runs every turn (its slots would drift against the ticks')
          stepDue: (processId, intervalMs, lastAt, now) => intervalMs <= TICK_INTERVAL_MS || stepDue(processId, intervalMs, lastAt, now),
          tickIntervalMs: TICK_INTERVAL_MS,
          keepAlive: (key, everyMs, send) =>
            repeatUntilNextTurn(key, everyMs, send, TICK_INTERVAL_MS, (err) => logger.warn({ err, key }, "keep-alive repeat failed")),
          compute,
          cachedRead,
          // the package's i18next namespace - its folder (devices/processes/<pkg>/process.ts, plugins/<pkg>/...)
          wem: (template: string, params?: MessageParams) => wem(template, params, path.basename(path.dirname(file))),
        },
      );
    }
  }
}
