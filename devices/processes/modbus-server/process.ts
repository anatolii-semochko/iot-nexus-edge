/**
 * "modbus-server" process kind - orchestrator side. Nothing to tick: the interface-service (apps/interface-
 * service) serves the export map and reports the process's metrics and warnings itself (api.ts). Registered
 * so the orchestrator knows the kind (a process of an unknown kind is skipped as "not loaded").
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- registry types live in nexus-edge's own orchestrator package, not importable here
export default function registerModbusServer(register: any): void {
  register("modbus-server", async () => {});
}
