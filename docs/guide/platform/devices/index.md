---
title: "Devices"
description: "The nodes and devices of the installation, and the simulator."
order: 2
---

The hardware side of the system: the nodes on the bus, the devices on them,
and the simulator that can stand in for any of them.

![The Devices page: each device with its status, its backend, its live value, its node and its type](screen:devices)

- **Nodes** - the controllers and the units on the bus: their type, group and
  location, whether their devices answer; a node's own commands and
  settings.
- **Devices** - every sensor and actuator with its live value, the node it is
  on and the backend that reads it; a row opens its value, its history and
  its settings.
- **Communication** - the buses' traffic (CAN, Modbus: each link's state,
  errors and devices) and the platform's own events as they come.
- **Simulator** - simulated nodes and devices with their values, for a site
  that is still being built or a demo without hardware.

Every list has the same filters - the status, the group, a search by any part
of a name - and on a phone keeps the columns you look for first.

![The nodes of the installation](screen:nodes)

![Communication -> Buses](screen:communication-buses)

![The Simulator](screen:simulator)
