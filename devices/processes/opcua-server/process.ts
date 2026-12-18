/**
 * "opcua-server" process kind - orchestrator side. Nothing to tick: the interface-service (apps/interface-service)
 * serves the variables and reports the process's metrics and warnings itself (api.ts). Registered so the
 * orchestrator knows the kind.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- registry types live in nexus-edge's own orchestrator package, not importable here
export default function registerOpcuaServer(register: any): void {
  register("opcua-server", async () => {});
}
