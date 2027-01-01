import { mkdir } from "node:fs/promises";

import fastifyCookie from "@fastify/cookie";
import fastifyJwt from "@fastify/jwt";
import fastifyMultipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";

import { loadApiPlugins } from "./apiPlugins.js";
import { config } from "./config.js";
import { startEdgexPushBridge } from "./edgexPushBridge.js";
import { reconcileNodeHeartbeats } from "./nodeHeartbeatReconcile.js";
import { reconcileEdgeXAdminStates } from "./edgexAdminReconcile.js";
import { registerAccessGuard } from "./access/guard.js";
import { logStreams } from "./logger.js";
import { startMaintenance } from "./maintenance.js";
import { recoverInterruptedRuns } from "./ai/calendar.js";
import { importEnvConnection } from "./ai/connections.js";
import { startEntityChangeListener } from "./entityChanges.js";
import { runExtraMigrationsOnStart } from "./extraMigrations.js";
import { syncLibrary } from "./libraryCatalog.js";
import { startProcessStateBroadcastLoop } from "./processBroadcast.js";
import { initUnreadCounts } from "./processMessages.js";
import { startNodeSamples } from "./nodeSamples.js";
import { startManualReassert } from "./valueReassert.js";
import { authRoutes } from "./routes/auth.js";
import { dashboardCardRoutes } from "./routes/dashboardCards.js";
import { aiRoutes } from "./routes/ai.js";
import { registryRoutes } from "./routes/registry.js";
import { accessRoutes } from "./routes/access.js";
import { dnpRoutes } from "./routes/dnp.js";
import { dataLoggerControlRoutes } from "./routes/dataLoggerControls.js";
import { deviceGroupRoutes } from "./routes/deviceGroups.js";
import { deviceRoutes } from "./routes/devices.js";
import { heartbeatControlRoutes } from "./routes/heartbeatControls.js";
import { libraryRoutes } from "./routes/library.js";
import { logRoutes } from "./routes/logs.js";
import { visitRoutes } from "./routes/visits.js";
import { clientErrorRoutes } from "./routes/clientErrors.js";
import { busRoutes } from "./routes/buses.js";
import { busEmulatorRoutes } from "./routes/busEmulator.js";
import { interfaceRoutes } from "./routes/interfaces.js";
import { mapRoutes } from "./routes/map.js";
import { mediaRoutes } from "./routes/media.js";
import { nodeDetailsRoutes } from "./routes/nodeDetails.js";
import { messageGroupRoutes } from "./routes/messageGroups.js";
import { messageLevelRoutes } from "./routes/messageLevels.js";
import { messageSignalTimingRoutes } from "./routes/messageSignalTiming.js";
import { nodeGroupRoutes } from "./routes/nodeGroups.js";
import { nodeRoutes } from "./routes/nodes.js";
import { processGroupRoutes } from "./routes/processGroups.js";
import { dayNoteRoutes } from "./routes/dayNotes.js";
import { processRoutes } from "./routes/processes.js";
import { fleetRoutes } from "./routes/fleet.js";
import { notifyRoutes } from "./routes/notify.js";
import { startNotifications } from "./notify/engine.js";
import { startLinkSender } from "./link/sender.js";
import { startTaskWatch } from "./link/tasks.js";
import { seriesRoutes } from "./routes/series.js";
import { serviceRoutes } from "./routes/service.js";
import { serviceDatabaseRoutes } from "./routes/serviceDatabase.js";
import { systemTickRoutes } from "./routes/systemTick.js";
import { tabGroupRoutes } from "./routes/tabGroups.js";
import { profileRoutes, userDirectoryRoutes, userRoutes } from "./routes/users.js";

/**
 * Builds, wires and starts the whole API service - the "Rasbora as a
 * dependency" entrypoint (extension points design, AGENTS_TO_DO.md
 * 2026-07-28): a target project's own process imports and calls this
 * directly instead of running this app's own index.ts. Built-in routes,
 * command-API extension points (apiPlugins.ts - Library then private,
 * both driven entirely by config/env, nothing a caller needs to pass
 * here) and the broadcast loop are all set up identically either way -
 * this repo's own index.ts (still the container's actual entrypoint,
 * unchanged) is now just a one-line caller of this function.
 */
export async function startApiServer(): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: config.logLevel, stream: logStreams() }, disableRequestLogging: config.requestLog !== "all" });
  if (config.requestLog !== "all") {
    // only the failed requests (config.requestLog)
    app.addHook("onResponse", async (request, reply) => {
      if (reply.statusCode >= 500) {
        request.log.error(
          { method: request.method, url: request.url, statusCode: reply.statusCode, responseTime: reply.elapsedTime },
          "request failed",
        );
      }
    });
  }

  app.get("/health", async () => ({ status: "ok", service: "api" }));

  // Created on startup rather than lazily on first upload - one place that
  // can fail loudly at boot instead of on some user's first avatar upload.
  await mkdir(config.uploads.avatarsDir, { recursive: true });
  await mkdir(config.media.dir, { recursive: true });

  await app.register(fastifyCookie);
  await app.register(fastifyJwt, {
    secret: config.auth.jwtSecret,
    cookie: { cookieName: config.auth.cookieName, signed: false },
  });
  // every route's access - one check before any handler (access/guard.ts)
  registerAccessGuard(app);
  await app.register(fastifyMultipart);
  // Avatars, reachable at /uploads/avatars/<file> - proxied by apps/ui's
  // nginx at /api/uploads/... (AGENTS.md section 13), same as every other
  // apps/api route.
  await app.register(fastifyStatic, { root: config.uploads.avatarsDir, prefix: "/uploads/avatars/" });
  // Library Catalog icons (AGENTS.md section 32) - library_items.icon_path
  // values point directly at these mounts. `decorateReply: false` on every
  // registration after the first avoids @fastify/static's "sendFile
  // decorator already added" error when registering more than once.
  await app.register(fastifyStatic, {
    root: config.apiPlugins.builtinDevicesDir,
    prefix: "/library-assets/library/",
    decorateReply: false,
  });
  // each project root at /library-assets/<label>/ (projectRoots.ts - the first "private")
  for (const root of config.apiPlugins.extraDirs) {
    await app.register(fastifyStatic, { root: root.dir, prefix: `/library-assets/${root.label}/`, decorateReply: false });
  }

  await app.register(authRoutes);
  await app.register(mediaRoutes);
  await app.register(nodeDetailsRoutes);
  await app.register(mapRoutes);
  await app.register(userRoutes);
  await app.register(userDirectoryRoutes);
  await app.register(profileRoutes);
  await app.register(nodeRoutes);
  await app.register(nodeGroupRoutes);
  await app.register(deviceRoutes);
  await app.register(deviceGroupRoutes);
  await app.register(registryRoutes);
  await app.register(accessRoutes);
  await app.register(heartbeatControlRoutes);
  await app.register(dataLoggerControlRoutes);
  await app.register(libraryRoutes);
  await app.register(processGroupRoutes);
  await app.register(processRoutes);
  await app.register(dayNoteRoutes);
  await app.register(tabGroupRoutes);
  await app.register(dashboardCardRoutes);
  await app.register(seriesRoutes);
  await app.register(fleetRoutes);
  await app.register(notifyRoutes);
  await app.register(dnpRoutes);
  await app.register(aiRoutes);
  await app.register(messageGroupRoutes);
  await app.register(messageLevelRoutes);
  await app.register(messageSignalTimingRoutes);
  await app.register(logRoutes);
  await app.register(visitRoutes);
  await app.register(clientErrorRoutes);
  await app.register(busRoutes);
  await app.register(busEmulatorRoutes);
  await app.register(interfaceRoutes);
  await app.register(systemTickRoutes);
  await app.register(serviceRoutes);
  await app.register(serviceDatabaseRoutes);

  // Command-API extension points (extension points design, AGENTS_TO_DO.md
  // 2026-07-28) - Library and private DNP api.ts plugins, registered after
  // every built-in route so a plugin can't accidentally shadow one.
  await loadApiPlugins(app);

  // Recomputes the notification center's unread counters from Postgres
  // (AGENTS.md section 25) before the broadcast loop's own first tick reads
  // them - Redis is ephemeral, this is what keeps it from starting stale
  // (or at zero) after a restart.
  await initUnreadCounts();
  startProcessStateBroadcastLoop();
  // Device pushes (AGENTS.md section 80) - EdgeX bus -> normal reading path.
  startEdgexPushBridge();
  startManualReassert();
  startNodeSamples();
  // Change notifications (entityChanges.ts) - Postgres -> nexus.events.
  startEntityChangeListener();

  // Library Catalog (AGENTS.md section 32) - rebuilt on every startup (the
  // user's own explicit spec: "метод аналізу... повинен запускатися
  // автоматично при билді проекту"), same idempotent-on-every-start
  // convention as node-pg-migrate's own migrations. Also available on
  // demand via POST /library/sync for a mid-session folder move. Logged,
  // not fatal - a Library Catalog sync failure shouldn't block the whole
  // API from starting.
  try {
    await syncLibrary();
  } catch (err) {
    app.log.error({ err }, "Library Catalog sync failed on startup");
  }

  // the first AI connection from the old .env settings, once (ai/connections.ts)
  try {
    await importEnvConnection();
  } catch (err) {
    app.log.error({ err }, "AI connection import from .env failed");
  }
  // scheduled AI runs this api was running when it stopped (ai/calendar.ts)
  try {
    await recoverInterruptedRuns();
  } catch (err) {
    app.log.error({ err }, "AI calendar recovery failed");
  }

  // The project's own migrations (extraMigrations.ts) - after the core's (run before this process started), with the api
  // plugins loaded (they hear of it via onProjectMigrationsApplied) and BEFORE the api answers: on a slow computer a fresh
  // database takes a minute, and processes that start meanwhile read and command half-configured devices. A failure is
  // logged, the api starts anyway - the person repairs it from the panel (POST /dnp/migrations/apply).
  await app.ready();
  try {
    await runExtraMigrationsOnStart();
  } catch (err) {
    app.log.error({ err }, "project migrations on start failed");
  }

  await app.listen({ port: config.port, host: config.host });

  // the nightly jobs: the guests' conversations and the ended sessions, the logs' retention, the samples' policy (maintenance.ts)
  startMaintenance();
  // the link to another system, if this one reports to it (link/sender.ts)
  startLinkSender();
  startTaskWatch();
  // email, Telegram, webhooks (notify/engine.ts)
  startNotifications();

  // a physical node's heartbeat onto its devices in EdgeX - the nodes installed before, a
  // migration's bus_config.heartbeat included (PLAN_LIVENESS.md)
  void reconcileNodeHeartbeats()
    .catch((err: unknown) => app.log.warn({ err }, "node heartbeat reconcile failed"))
    .then(() => reconcileEdgeXAdminStates())
    .catch((err: unknown) => app.log.warn({ err }, "EdgeX admin state reconcile failed"));
  return app;
}
