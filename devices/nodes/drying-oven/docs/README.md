# Drying Oven (batch)

A batch drying / curing oven of a metal shop: an insulated chamber with its electric heater bank and
circulation fan, a temperature probe in the air stream and the heaters' power meter. Reports the chamber
temperature and the heaters' electric power; its heaters switched on / off. Driven by the `drying-oven`
process (simulated - the chamber's heat balance, the door opened for every load).

Added 2026-11-18 for the metal shop (the demo's factory) - the parts' drying after the anodizing line.
Off-the-shelf equipment - no firmware of ours; read over Modbus TCP once the device service has a Modbus
transport, `backend: virtual` (simulated) until then.

## Devices

| Device (type) | Meaning |
|---|---|
| `temperature` | chamber temperature, C |
| `heater` | the heater bank on / off |
| `power` | the heaters' electric power, kW |
| `setpoint` | with a PLC - the set point written to it, C |
| `switch` | with a PLC - its over-temperature trip (the heater held off) |

## With a PLC (2026-12-18)

The oven may have its own controller: the `drying-oven` process with `control: "plc"` writes only the set point
and reads the heater's state and the trip; the PLC does the two-point control (on below set - band / 2, off above
set + band / 2) and the interlock (the heater off at the trip temperature, released a band below it) - the control
loop runs in the PLC even without Nexus Edge. The reference program and its register map - `node.yaml`
`modbus.registers` (OpenPLC Runtime, the demo's `demo/openplc/oven_control.st`).
