// The platform's tick, ms: every process's turn comes once per tick (ORCHESTRATOR_TICK_INTERVAL_MS, 500 - 5000,
// 1000 by default). One setting for the whole system; a slower pace of one process is its kind's `intervalMs`
// (schedule.ts), a control loop faster than the tick - a node's firmware, a PLC or a service of its own.
import { config } from "./config.js";

export const TICK_INTERVAL_MS = config.tickIntervalMs;
