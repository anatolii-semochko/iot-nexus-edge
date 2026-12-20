---
title: "Devices"
description: "The devices - their values, modes, simulation, logging and heartbeat control."
order: 2
---

![The Devices page](screen:devices)

Every device with its node, type, value and the time it was read; overdue
values are highlighted. A physical device that does not answer is an
**Error** too, with the reason on the status's hover and in the row's Value
tab (**Read error**) - see "Does a device answer?" below.

- **The value** - live (pushed, no refresh needed); the units; a device you may
  control - its manual value or command.
- **Auto / Manual** - a device's resource follows the processes (Auto) or a
  person's value (Manual); safety rules refuse a forbidden combination.
- **The row** - expand it for the info (backend, EdgeX name and status,
  capabilities, created), the value's settings, the media (a camera's images),
  data logging and heartbeat control for it.
- **Simulated** - a simulated device's value can be set in place.
- **Groups** - device groups for the business view.

![A device expanded - its info and settings](screen:devices-expanded)

## A device's settings

The row's settings button:

- **Name**; **Node** - the node it belongs to (or none - a standalone device);
- **Connection** - virtual or physical, and for a physical one its transport
  and address (below);
- **Physical ID** - its address on the bus or in EdgeX, for the real unit;
- **Device Groups** - the business groups it is in;
- **Background color when active** - how its row and tile light up when on;
- **Simulate** - whether this device is played by the simulation.

A camera's device has a **Media** tab: the latest image, the stored ones,
**Upload image** and **Delete image** (with everything stored with it).

## The connection - virtual or physical

A device is **virtual** - the simulation plays it - or **physical**: a real
unit on a transport of the device service. The connection is set when the
device is added (Library -> the device type -> **Add device**) and changed in
its settings.

![Add device - a power meter on Modbus TCP: the transport, its address and where the value is](screen:device-add-physical)

- **Transport** - Modbus, CAN, CANopen or MQTT; the form shows only its
  fields. Modbus: the mode (tcp - host and port; rtu - the serial port, its
  speed and framing) and the unit ID. CAN: the bus (the known ones are
  suggested), the CAN ID, the byte offset, the frame prefix. CANopen: the bus
  and the node ID. MQTT: the node and the device in the topic.
- **Where the value is** - Modbus: the table, the register address, the value
  type, the word order, the scale and offset; CANopen: the index, the
  subindex, the data type. Usually the device type already says it - an empty
  field takes the type's.
- **Checked on saving** - a wrong value (an unknown mode, a missing register)
  is refused at once with the reason, not at the first read.

![A physical device's settings - the grid meter's power on Modbus TCP](screen:device-connection)

Changing the connection of a device in use is a commissioning step, not a
switch: the device takes the new connection on its next read, without a
restart, and the value it had is not carried over - put a running actuator
into a safe state first. A whole node moves between the real unit and the
simulation on the Nodes page (**Physical / simulated**). Seeing and changing
the connection needs the right to register devices - it names hosts and
buses.

## Does a device answer?

Whether a physical device answers is its standard state in EdgeX - **UP** or
**DOWN** - set by the device service the way its bus says it:

- **A device that is asked** (Modbus, a CANopen object): after 3 failed
  requests in a row it is DOWN; the service stops asking it and tries once
  every 10 s until it answers, then it is UP again (`DEVICE_ALLOWED_FAILS`,
  `DEVICE_DOWN_TIMEOUT_S`).
- **A node that repeats a heartbeat** (a CANopen node's 700h + node-ID, the
  platform's own nodes' heartbeat frame): silent longer than its consumer
  time - its devices DOWN, its next frame - UP. A CANopen node that booted
  again (boot-up, pre-operational) is started again - Nexus Edge is the bus's
  NMT master.
- **A network node on MQTT**: its Last Will - `offline` on its status topic,
  published by the broker when the node vanishes - its devices DOWN; `online`
  - UP.

A DOWN device has no value meanwhile (the list shows "-") and its last error
says why. Its node's status follows (Nodes), and so does what a SCADA reads
from Nexus Edge - each interface in its own standard (Communication,
Interfaces).
