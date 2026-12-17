---
title: "Communication"
description: "How the installation talks: the buses' traffic and the platform's own event bus."
order: 3
---

The path a value takes - a frame on a bus, then an event inside the platform -
on one page with two tabs.

![The Communication page: the Buses tab - each link with its state, its traffic, its errors and its devices](screen:communication-buses)

**Buses** - every link the device service has used: a CAN interface, a Modbus
TCP host, a serial line (RS-485).

- **State** - open (the link is up now) or down.
- **Received / Sent** - CAN frames; Modbus answers and requests. The time of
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

![The Events tab: every value and command as it arrives](screen:live-events)

**Events** - every value and command on the platform's event bus as it
arrives, with a filter - to watch the system breathe or to find a device that
talks too much or too little.
