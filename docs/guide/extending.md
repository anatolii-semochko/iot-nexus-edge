---
title: "Extending"
description: "Your own devices, nodes and processes - a target project on the Rasbora core."
order: 8
---

The core stays as it is; a **target project** builds on it - its own
packages (DNP), migrations, commands, process kinds, UI and AI support - and
can build on another target project in turn (e.g. a project on top of the
aquarium packages).

![An old machine with new sensors, a node and a control panel around it](screen:pic-retrofit)

## A new project

```
make new-project
```

asks for the display name and the folder (anywhere - `.env` records where the
core is), and generates the project from `templates/target-project/`: its own
git repository, the compose files, the UI image, the Makefile, empty
`plugins/` and `migrations/`. Then, in the new folder:

```
make up-all
```

## What a project adds

- **Device and node types** ([Adding a device](../adding-devices/)) - a package with its contract, the EdgeX device
  profile, safety rules, and its controls and simulator in the UI.
- **Process kinds** - `make add-process-kind KIND=<a template kind>
  TARGET=<project> [NEW_KIND=<name>]` copies a process template into the
  project's `plugins/`; the process gets its config schema, commands, state,
  its scene and avatars for the Dashboard.
- **Migrations** - seed data and tables, applied at the API's start.
- **UI** - a package's `ui/register.js` registers its panels and Dashboard
  components; its texts are translated in its own `ui/locales/`.
- **AI support** - a package's manifest declares the work types its instances
  get and which of them may run on a schedule; its prompts and tools.

A package shows up in the Library at the next start: its description, its
documentation and its technical data come from its own files.

![A package opened in the Library: the overview, the documentation, the compatibility and the technical data](screen:library-package)

A new process kind gets its **Add process** button there too - the form below
comes from the template `example-threshold-monitor`.

![The form that adds a process: the name, the group, the type and the settings](screen:library-add-process)

## Translations

The interface's texts are English keys in `t('...')`. For new code:

```
node scripts/i18n-wrap.mjs <your package's ui folder>
node scripts/i18n-check.mjs --write --plugins <your project>/plugins
```

then fill the language files (`ui/locales/uk.json`, `de.json`, `es.json`).

The full guide - `docs/CREATING_A_TARGET_PROJECT.md` in the core's repository.
