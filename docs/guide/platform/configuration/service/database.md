---
title: "Database"
description: "System stamps - save, download, apply the configuration; the logs - download and clear."
order: 2
---

![Service - Database](screen:service-database)

- **System stamps** - save the configuration (devices, nodes, processes,
  users, roles, groups, the Dashboard's cards) as a state; download it as a file; apply a saved one or upload
  one back - with a compatibility check first. Applying replaces the whole
  configuration; the logs stay.
- **Logs** - download them, or clear them up to a date (per object, with the
  volumes shown first). Active warnings and pending proposals are kept.

![Saving a stamp: its name - the date and the time unless you type your own](screen:state-save)

![Clearing the logs: up to a date, for the objects you tick; the size of each is shown first](screen:logs-clear)

Save a stamp before every larger change - new packages, many settings at once,
an update. If something goes wrong, applying it brings the configuration back;
the logs and the time series stay as they are.

Keep several, each with a name that says why: `Stable version`, `Before the update`, `Trial settings`. A state saved by
another version of the system stays in the list and can be downloaded or deleted, but not applied.
