---
title: "Adding a device"
description: "How a new device joins Rasbora: a type from the Library, a manufacturer's own type, the bus, the simulation and the real connection."
order: 7
---

Every device gets into Rasbora the same way, whether it is a pH probe, a
pump, an electricity meter or a whole heat pump: the system has to know **what
it is** (its type in the Library) and **where it is** (its bus and address).
After that the device has a live value, history, limits, a place on the
Dashboard and in the AI Assistant's answers.

There are three cases, from the easiest to the most work:

| Case | What is needed |
|---|---|
| The type is already in the Library | A form in the interface, no code |
| A new device on a familiar bus | Its own package: a few text files |
| A new board without its own protocol | The package and firmware on the ready CANopen library |

## How a device is described

- **Device** - one value or one action: a temperature, a flow, a pump's
  power, a relay.
- **Node** - what hangs on the bus with one address and carries several
  devices: a meter, a controller, a probe board. Each device has a **role** in
  it (`water-temperature`, `heater`): processes find a device by its role, not
  by its name.
- **Process** - the logic: it holds a temperature, doses, watches limits. A
  sensor needs none, its value is seen without a process.
- **Package** - the folder that brings all of this into the Library: the
  description, the safety rules, the icon, the documentation.

## Which buses are supported

| Bus | For what | What the system must know |
|---|---|---|
| **Modbus** TCP / RTU (RS-485) | Meters, inverters, pumps, industrial controllers | The host or the serial line, the Unit ID, the register map |
| **CANopen** | Your own boards, drives, sensors | The Node ID and the objects (index, subindex) |
| **CAN** | Simple boards with their own frames | The frame's identifier, the offset in it |
| **MQTT** | Wi-Fi and Ethernet devices | The names of the node and the device in the topic |

A device with **only its own HTTP or cloud API** is not connected by the form:
the package needs an adapter, a small program module that reads the API and
passes the values on. The weather forecast and the energy prices come into the
system through such modules.

## 1. The type is already in the Library

Temperature, pH, pressure, flow, power, a relay, a valve and dozens of others
are already there.

1. **Library** -> the device's type -> **Add device**.
2. The name, the node it stands on and its role.
3. The connection: **virtual** (played by a simulation) or **physical**: the
   transport, the address and where the value lives. A wrong value is refused
   on saving, with the reason.
4. The value appears in **Devices** at once, no restart is needed.

![Add device - a power meter on Modbus TCP: the transport, its address and where the value lives](screen:device-add-physical)

A whole node - an aquarium's base, a CO2 module - is added with **Add node**:
its devices are created together, by the list in its type. Uncheck what your
unit does not have.

## 2. Your own device: a package

If the Library has no such type, it is described by a package. This is a folder
of text files; the simplest sensor needs no program code.

| File | What it says |
|---|---|
| `library.json` | The name and the description in the Library |
| `contract.schema.ts` | The value's type, its unit, read only or writable |
| `edgex-device-profile.yaml` | The same for EdgeX, the layer that talks to devices |
| `safety.yaml` | States the device must never be in |
| `config/default-state.yaml` | The initial value for the simulation |
| `icon.svg`, `docs/README.md` | The icon and the documentation, which the AI Assistant reads too |

For example, the whole description of a water flow sensor:

```ts
export const waterFlowContract = {
  deviceType: 'water-flow',
  readOnly: true,
  valueType: 'Float32',
  units: 'L/h',
  description: 'Water flow rate in a pipe, L/h - read-only sensor',
}
```

### A device with several values: a node

A meter or a controller is described by its `node.yaml`: the bus and where each
value lives. For Modbus this is the register map from the device's manual:

```yaml
nodeType: grid-meter
bus:
  type: modbus-tcp
modbus:
  registers:
    voltage-l1: { table: holding, register: 19000, rawType: float32 }
    power:      { table: holding, register: 19026, rawType: float32, scale: 0.001 }
    frequency:  { table: holding, register: 19050, rawType: float32 }
```

The person who installs it then enters only the address: the type already knows
the registers.

### A Wi-Fi or Ethernet device: MQTT

The device publishes its value and listens for commands in two topics, the
value is plain text (`21.5`, `true`):

```
<root>/<node>/<device>/state   the device -> Rasbora
<root>/<node>/<device>/set     Rasbora -> the device
<root>/<node>/status           online / offline (the Last Will)
```

The devices' broker is meant for the local network only: do not open it to the
Internet.

### Your own board

For an STM32 class microcontroller there is a small ready CANopen library
(`devices/firmware-lib/canopen-node`): the heartbeat, reading and writing
objects, sending values on a timer. The objects are the ones in `node.yaml`, and
a check compares the firmware with it. The weather station and the light node
work this way.

## 3. What is added on top, when needed

- **Logic** - a process: a schedule, a target, a calibration, dependence on
  other services.
- **Safety** - the rules of the whole installation: what stops the device and
  what raises an alarm.
- **Its own look** - a control, a scene on the Dashboard. Without them the
  device is still seen and controlled on the common pages.
- **The AI Assistant** - it reads the package's documentation; the package may
  also bring its own tasks and prompts.

How to create a project for your packages - [Extending](../extending/).

## Simulation first, then hardware

You can start before the board exists:

1. **A virtual device** - the type's value is set by hand or by a model. The
   control, the limits and the interface are tuned on it.
2. **The device emulator** - the same node answers on a real Modbus, CANopen or
   MQTT protocol, by its description from the Library. You can also make it
   silent or answer with an error and see how the system behaves.
3. **The real device** - in its settings the connection is changed to the
   physical one. The processes, the history and the Dashboard stay.

![An emulated bus opened: every address of the device emulator, its devices and what it does](screen:communication-emulator)

## What to prepare

- the protocol and the register, object or topic map;
- the units, the limits and how often the value changes;
- what is a safe state when the connection is lost;
- what may be controlled from outside and what must not be;
- a unit to test with, or at least a recorded exchange.

## How to check it

- **Communication -> Frames** shows every exchange: the address, the raw data,
  the device, the reply time.
- **Devices** shows whether the device answers; disconnect it and see that it
  becomes DOWN and a message comes.
- For an actuator, check its safe state separately: what it does when the
  controller or the bus is gone.

Something does not work? Each message and what to do about it - [Errors and fixes](../troubleshooting/).
