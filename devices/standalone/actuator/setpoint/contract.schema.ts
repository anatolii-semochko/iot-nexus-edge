/**
 * Set point - atomic numeric actuator, independent library Device type (AGENTS.md section 7/30/32; iot
 * AGENTS_TO_DO.md 2026-12-18 - the Modbus plan's stage 4, the demo's oven PLC). The target a controller holds
 * its process at - a PLC's temperature set point, a drive's speed reference: Nexus Edge writes it (AUTO from a
 * process, MANUAL by a person), the controller does the control itself. One Float32 value; its unit is the
 * device's (capabilities `unit`), its range the controller's (`min` / `max` where a project knows them).
 *
 * The source of truth its EdgeX profile (edgex-device-profile.yaml; the loaded copy
 * apps/device-service/res/profiles/NexusEdge-Setpoint.yaml) is meant to agree with - kept in sync by hand, as
 * every device type's (AGENTS.md section 7).
 */
export const setpointContract = {
  deviceType: 'setpoint',
  // an ordinary actuator - AUTO / MANUAL (the Dual Devices Model)
  readOnly: false,
  valueType: 'Float32',
  step: 0.1,
  description: 'A set point written to a controller (its unit - the device\'s)',
}
