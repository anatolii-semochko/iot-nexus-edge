# Drying Oven

A batch drying / curing oven of the metal shop (the demo's factory, 2026-11-18, step 4), after the anodizing
line.

- **The batches:** the line's finished bars (`lineProcessId` - its `recent` list) queue at the oven by their own
  numbers;
  `oven.capacity` of them dry together, each for `oven.dryMin` counted only while the chamber is within
  `oven.readyBelowK` of its set point; a dried batch goes on to QC (counted).
- **The chamber** (`oven` - node type `drying-oven`): the heaters (`heaterKw`) by the band (`setpointC`,
  `tolC`); every load and unload opens the door (`doorLossKwh`), the cold parts take their heat (`partsKwh`).
  The door is open only while the line's worker loads it or the packer takes a dried batch out; empty or with a
  dried batch waiting, it stays closed - the chamber keeps its heat (2026-11-30). After a load it heats back;
  off its band (8 K) longer than `oven.recoverMin` (default 15 min) only is a fault - the warning, the metric
  `tempFault` (the shop panel's red lamp).
- **Simulated** oven - its temperature and the heaters' power from the model; a physical one is read and only
  its heaters are written (AUTO).
- **Metrics:** the temperature, the set point, heating, the power, the batches drying (their time left), the
  queue, today (the batches, kWh); **series** `oven.tempC`, `oven.powerKw`; **WEM** - the chamber off its band
  while drying, three batches or more waiting.

## With the oven's own PLC (`oven.control: "plc"`, 2026-12-18)

The oven may have its own controller - the usual split of a plant (ISA-95 levels 1-2 in the PLC, level 2-3 in
Nexus Edge): the PLC switches the heater by the band and trips it on over-temperature even without Nexus Edge;
the process writes the set point (`oven.devices.setpoint` - a `setpoint` device, AUTO) and reads the heater's
state (`devices.heater`, read-only then) and the trip (`devices.trip`). The model keeps only the chamber's physics
(a simulated node: its temperature written over the bus as the probe would). Warnings: the PLC not answering (the
heater taken as off), the PLC's trip. Metrics: `control`, `plc` (`heater`, `trip`, `ok`). The reference program and
its register map - the node type's `node.yaml` (`modbus.registers`); the demo runs it on OpenPLC
(nexus-edge-tech `demo/openplc/`).
