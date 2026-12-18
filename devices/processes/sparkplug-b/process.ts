/**
 * "sparkplug-b" process kind - orchestrator side. Nothing to tick: the interface-service (apps/interface-service)
 * runs the edge node and reports the process's metrics and warnings itself (api.ts). Registered so the
 * orchestrator knows the kind.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- registry types live in nexus-edge's own orchestrator package, not importable here
export default function registerSparkplugB(register: any): void {
  register("sparkplug-b", async () => {});
}
