---
title: "Commands"
description: "The host's shutdown and restart."
order: 3
---

![Service - Commands](screen:service-commands)

Shut down or restart the machine the system runs on (not just the browser's
tab) - each with a confirmation; available when the host allows it.

Both are off in a new installation, so nobody stops a shared computer by
accident. On a machine that runs only Rasbora, e.g. a Raspberry Pi in a
cabinet, switch them on in `.env` - `SHUTDOWN_ENABLE=true`,
`RESTART_ENABLE=true` - and run `make up-all` again. A person also needs the
right to run them (Users -> Roles -> Sections -> Service: Control).

After a restart the platform comes back by itself: the containers start with
Docker, and the processes go on from their stored state.

![The right is a tick in the role: Service - Control](screen:role-sections)
