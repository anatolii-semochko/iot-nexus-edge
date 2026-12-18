# Set point

Atomic numeric actuator: the **target a controller holds its process at** - a PLC's temperature set point, a
drive's speed reference, a thermostat's target. Nexus Edge writes it; the controller does the control.

## Behavior

- One value, `Float32`; its unit is the device's (capabilities `unit`, e.g. `°C`).
- An ordinary actuator: `AUTO` (a process writes it) / `MANUAL` (a person) - the Dual Devices Model.
- No device-level safety rule: the controller's own limits (a PLC's interlocks) and the node type's apply.

## Used by

- The `drying-oven` process with `control: "plc"`: it writes the oven's set point to the PLC, which switches
  the heater itself (the demo's OpenPLC, nexus-edge-tech `demo/openplc/`).

## History

- 2026-12-18 - added with the oven PLC (the Modbus plan's stage 4).
