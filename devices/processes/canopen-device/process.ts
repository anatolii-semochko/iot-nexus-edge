/**
 * "canopen-device" process kind - orchestrator side. Nothing to tick: the interface-service (apps/interface-service)
 * runs the CANopen node and reports the process's metrics and warnings itself (api.ts). Registered so the
 * orchestrator knows the kind.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- registry types live in nexus-edge's own orchestrator package, not importable here
export default function registerCanopenDevice(register: any): void {
  register("canopen-device", async () => {});
}
