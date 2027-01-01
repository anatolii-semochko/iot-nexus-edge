---
title: "Nodes"
description: "The nodes - their status (do their devices answer), simulation, settings and devices."
order: 1
---

![The Nodes page](screen:nodes)

Every node of the installation with its type, its status and how many of its
devices answer. A search, a status filter (all, error, warning, simulation)
and groups narrow the list.

- **Status** - drawn from its devices: every one answers - OK, some do not - a
  warning, none does - an error; the badge says how many (Devices, "Does a
  device answer?"). A simulated node is marked so.
- **Physical / simulated** - a simulated node's world is the model's: the
  simulation processes give it its values. It may be switched on when the
  model reaches the node - one of its devices on an emulated bus (the device
  emulator - Communication, Buses), or no hardware devices at all; the rest
  may be real (a real controller with an emulated plant - hardware in the
  loop). The model never writes a real line.
- **The row** - expand it for the node's devices; the settings (name, group,
  parent node, the maker's model, its photo, the place on the map); the Library
  link of its type.
- **Groups** - node groups for the business view (a building, a tank).

## A node's settings

- **Name**, **Group** (the node groups), **Attached to** - the node it plugs
  into (a building's controller, a bus master) or **Not attached**;
- **Model** - the maker's model of the real unit (its Library type stays);
- **Photo of the unit** - the real one, shown in its popup's Photo tab;
  **Remove the current photo**;
- **Position on the map** - latitude and longitude (both or none), shown in
  the popup's Map tab.

![A node's settings](screen:node-settings)

## How a node is watched

A node's state is its devices' - nothing of its own to count. The timing is
set where the bus is: a node that repeats a heartbeat - a CANopen node's
700h + node-ID, the platform's own nodes' heartbeat frame (its type's
`bus.heartbeat`: the frame and how long a silence may last, 3 s by default)
- is watched by the device service, as a CANopen heartbeat consumer does; a
network node on MQTT tells it itself with its Last Will. A node installed
before gets its type's heartbeat on its devices when the system starts.

Heartbeating Control (Processes) raises the alarm for a node that is watched:
**Some devices down** and **All devices down** - each off or a message level,
no time of their own. Its message says how many of the node's devices do not
answer.

## What a lost connection cost

Some nodes number their samples (their type's `bus.samples`). For such a node
the expanded row shows:

- **Lost samples in 24 h** - taken by the node, but never received;
- **Restarts in 24 h** - the node started anew, not only lost its connection;
- the last breaks: from when to when, and how many samples were lost.

Lost samples are counted, not recovered: the node doesn't keep them. How many a
node took just before its restart can't be known.

![An expanded node: 18 samples lost and three restarts in 24 hours, each break with its time](screen:node-gaps)
