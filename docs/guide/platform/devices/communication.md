---
title: "Communication"
description: "How the installation talks: the buses and their frames, the platform's own event bus, and Rasbora as a Modbus device for a SCADA."
order: 3
---

The path a value takes - a link, the frames on it, an event inside the
platform, and what a system outside reads and writes - on one page with four
tabs.

![The Communication page: the Buses tab - each link with its state, its traffic, its errors and its devices](screen:communication-buses)

**Buses** - every link the device service has used: a CAN interface, a Modbus
TCP host, a serial line (RS-485) - on the device's own port or behind an
Ethernet converter (`rtuovertcp://host:port`, the RTU frames passed over TCP) -,
the broker of the network nodes (MQTT).

- **State** - open (the link is up now) or down.
- **Received / Sent** - CAN frames; Modbus answers and requests; MQTT messages. The time of
  the last answer is under the link's name.
- **Errors** - with the transport's own counters: Modbus timeouts (no answer),
  exceptions (the device answered "wrong address", "busy"...) and reconnects;
  the last error with its time.
- **Last activity** and **Devices** - the devices served over the link and
  their nodes.

The table is re-read every few seconds. A link appears with its first device;
a person limited to some installations sees only the links of their devices.
Too many timeouts on a serial line - check the wiring, the terminators and the
speed; exceptions - the register map.

**Bus settings** - the gear of a row (or **New bus**) gives a link a name and
a description. A bus is known by the address its devices already name
(`tcp://10.0.0.5:502`, `rtu:///dev/ttyUSB0`, `tcp://can-hub:7000`), so no
device has to change. For Modbus the bus also holds the link's own settings,
and they win over what each device repeats: a serial line's speed, parity and
stop bits, a request's timeout, its retries and a pause between requests (for
a slow device). One serial port is one line: a device whose own properties ask
for another speed or framing is listed under the link (**Asks for another
line**) - set the line once in the bus, and every device on it follows. A bus
no device uses yet is listed as "no devices yet". CAN's bit rate is set by the
operating system and the MQTT broker by the service, so their buses carry a
name and a description only.

![An emulated bus opened: each address of the device emulator with its devices and what it does](screen:communication-emulator)

**An emulated bus** - a bus whose settings name an **Emulator** (the URL of a
device emulator's line) is marked **Emulated**: its devices are not hardware
but the device emulator, which plays them on the same protocol from their
descriptions in the Library - a meter's register map, a CANopen node's
objects, a network node's topics - and answers as they would (an address
outside the map is refused, a measurement can't be written). Rasbora talks
to it exactly as to the real line; only the simulation's values take another
way - the emulator's own channel, not the bus, as a real meter gets its
voltage from its terminals, not from the master. Open the row: each address
(a Modbus unit, a CANopen node, an MQTT node) with its devices and what it
does - **Answers**, **No answer** (the master times out; a CANopen node is gone
from the bus, a network node goes offline) or an exception (Modbus 04, 06,
0B; a CANopen SDO abort). Rasbora then sees what a real failure looks like:
the devices DOWN, the node's status, the timeouts in the frame monitor - and
it recovers the same way. Changing it needs the right to simulate. A bus
without an emulator is real: no simulation writes to it.

![The Frames tab: the live frame monitor - each exchange with its address, data, devices and answer time](screen:communication-frames)

**Frames** - the live frame monitor: every exchange on the buses as it
happens, newest on top - like a bus sniffer, but read through the devices.

- **Address** - a CAN ID, a Modbus unit with the function and its range
  (`03 holding 19026 x2` - read two holding registers from 19026), an MQTT
  topic; RX / TX - a CAN frame received or sent.
- **Data** - the bytes of a CAN frame, the registers of a Modbus answer or
  write, an MQTT payload - in hex, as they went over the wire.
- **Devices** - whose value the frame carries, with their nodes.
- **Result** - the answer time, or the error: a timeout, a Modbus exception, a
  lost link.

Filter by bus, link, device and result, or search an address, a register or a
value; Pause stops the stream to read it, the bin clears it. The device
service keeps the last exchanges of each link for the monitor
(`BUS_MONITOR_FRAMES`, 2000 by default), so a device read only now and then
is still there next to a meter polled every second; picking a bus, a link or a
device searches all it keeps, and the lists offer every link and device the
service knows, even before a frame of it is on screen. Here a wrong word order or a neighbour register shows at once:
the raw registers beside the device that reads them.

![The Events tab: every value and command as it arrives](screen:live-events)

**Events** - every value and command on the platform's event bus as it
arrives, with a filter - to watch the system breathe or to find a device that
talks too much or too little.

![The Interfaces tab: the Modbus TCP server - its export maps, its clients, the writes from outside with their result](screen:communication-interfaces)

**Interfaces** - Rasbora seen from outside: a SCADA, a PLC or a building
system reads the installation as an ordinary Modbus TCP device.

- **Export maps** - each **Modbus TCP Server** process (Processes): its unit
  ID, how many tags it exports, whether writes from outside are allowed, the
  person it acts for, its requests, refusals and errors. A problem of the map
  (two tags on one register, a unit ID taken twice) is shown under its name.
- **Clients** - who has asked lately: the address, the unit ID, the requests.
- **Writes from outside** - every write a client asked for, done or refused,
  with the device and the value; a refusal - with the Modbus exception the
  client got and why.

The map is the process's config: each tag - a device, a table (holding /
input registers, coils, discrete inputs), the register, the type (16- / 32-bit
integer or float, the word order) and the scale. Writes stay off until the map
allows them and the tag is marked writable; a write then goes as a command of
the person set in the process's **Acts as** - with their rights, into the
command log ("via" the process), through the forbidden states and interlocks.
The port is published on this machine only, unless `MODBUS_SERVER_BIND` names
the network's address.

The gear of a map's row opens its process's settings right on this tab: the
unit ID (the group and the node, the folder, the bus and the node ID), writes
on or off, and the tags - each with its device, found by a part of its name or
its node's, and its place. The form follows the process kind's schema, and the
same schema checks what is saved. Above each adapter's maps - the service's own
settings (its port, its broker, its identity). They are set in the environment
where the stack is deployed, not on this page: opening a port to a network is
that person's decision.

![The Interfaces tab, Sparkplug B: the edge node on the broker - its topic, births and data, its commands](screen:communication-sparkplug)

**Sparkplug B** - the same installation on an MQTT Unified Namespace: each
**Sparkplug B Edge Node** process is one edge node
(`spBv1.0/<group>/.../<node>`) whose devices' values a host such as Ignition
or HiveMQ sees without any setup. The node announces every metric with its
name, type and value (BIRTH), then sends only what changed (DATA); when the
connection drops, the broker announces its death (the session's Will). A
host's command (NCMD / DCMD) is a write like any other - off until the map
allows commands and the metric is writable, then a command of the person the
process acts for. A host can always ask for the births again (Node
Control/Rebirth). The table shows the node's topic, its BIRTH and DATA
messages and the session's bdSeq; the writes - the command (DCMD / NCMD), the
Sparkplug device and the metric.

![The Interfaces tab, OPC UA: the server's endpoint, the process's folder, the writes from outside](screen:communication-opcua)

**OPC UA** - the installation as an OPC UA server (`opc.tcp://<host>:4840`):
each **OPC UA Server** process is a folder under Objects / Rasbora, its
tags variables in subfolders (a "/" in a name), with their units in the
description. A client - UaExpert, a SCADA, an MES - browses the tree, reads
the values and subscribes to them; a change reaches it as the values are
re-read. A Write is refused (BadNotWritable) until the map allows writes and
the tag is writable; then it goes as a command of the person the process acts
for, and a refusal comes back as BadUserAccessDenied (rights), BadOutOfRange
(the value) or BadInvalidState (an interlock). The server runs without
encryption or sign-in, so its port stays on this machine unless
`OPCUA_SERVER_BIND` names a trusted network.

**A device that does not answer** (DOWN - Devices, "Does a device answer?")
reaches each interface in its own standard, not as a stale value: the Modbus
TCP server answers exception **0B** (gateway target device failed to
respond); OPC UA returns **Bad_CommunicationError**, and a subscription is
told; Sparkplug B publishes the metric as **null**, and a Sparkplug device
whose every metric does not answer dies (**DDEATH**) and is born again
(**DBIRTH**) when one answers; the CANopen node aborts the SDO with
**0606 0000h** (access failed due to a hardware error).

**CANopen** - two ways. Inward, a device can be an object of a CANopen node's
dictionary (the `canopen` transport): Rasbora reads and writes it with SDO
- a text longer than 4 bytes (a display's lines) segmented - on the same CAN
bus as its own nodes, starts the node (NMT), and again after it reboots, and
watches its heartbeat (700h + node-ID); a value the node sends in a TPDO is
taken from its last frame (the device's `pdo` and `pdoOffset`), with nothing
asked on the bus - too old a frame is no value. The platform's own nodes (the
control node, the weather station, the aquarium's light and its panel) are
CANopen nodes since their firmware 2.0. Outward,
each **CANopen Device** process makes Rasbora a CANopen node itself: its
tags as objects of the manufacturer area (0x2000-0x5FFF), a TPDO with chosen
values while operational, its heartbeat - for a PLC or a machine's CANopen
master, which imports the node's **EDS** file from this tab. A master's write
is refused (abort 0x06010002) until the map allows writes; then it goes as a
command of the person the process acts for. A stack without a CAN interface
uses the software bus (`tcp://can-hub:7000`), as the demo does.

Something does not work? Each message and what to do about it - [Errors and fixes](../../../troubleshooting/).
