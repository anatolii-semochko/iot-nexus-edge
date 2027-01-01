---
title: "Simulator"
description: "Driving simulated devices by hand - develop and demonstrate without hardware."
order: 4
---

![The Simulator page](screen:simulator)

The simulated devices' controls: move a sensor's value, switch an input, and
watch the processes react - develop, test and demonstrate without the
hardware. Simulation processes model the slower physics on their own (a tank
warming, a battery charging).

A simulation process opened - an aquarium. On the left, what the model really
holds (what perfect sensors would read); in the middle, the faults you can
switch on - a failed probe, a jammed pump, a leak; on the right, what a person
would do - clean the filter, refill the bottles.

![A tank's simulation: the model's values, the faults and the person's actions](screen:simulator-tank)

## One simulation layer

A simulation has two parts, as in hardware-in-the-loop testing:

- **The model of the world** - the simulation processes: what the plant does
  (the oven heats, the shop draws power, a meter counts).
- **The devices** - where the model's values meet Rasbora. Two kinds:
  - **Virtual devices** - a value without a protocol, kept by Rasbora
    itself: quick for a large demo or a computed value.
  - **Emulated devices** - the **device emulator** plays the real ones on
    their real protocol (Modbus TCP and RTU, CANopen, MQTT), built from their
    descriptions in the Library. Rasbora reads and writes them as on a real
    installation, so a simulated and a real installation differ by the line's
    address, not by the software path - and a tool such as Wireshark or a
    Modbus client sees ordinary frames.

The model gives an emulated device what it measures over the emulator's own
channel, never as a master's write over the bus - a real meter takes no write
to its measurements either. A device can be made to fail (no answer, an
exception) on its emulated bus (Communication, Buses), to see how the
installation reacts. A node is simulated when the model reaches it (Nodes).

The emulator's lines are its configuration (the deployment's): each a
listener - a Modbus TCP port, an RS-485 line over TCP or a serial port, a CAN
bus, an MQTT broker - with the devices behind it by their address and their
Library type. A bus record whose **Emulator** names the line ties it to Rasbora
.
