# Changelog

The notable changes of Rasbora (Nexus Edge until 2026-12-28), newest first. The dated decisions behind
them - `docs/DEVELOPMENT_LOG.md`; how everything works - `AGENTS.md`.

## Unreleased

- Remote systems (`docs/LINK.md`): another Rasbora, or a controller of any make, reports its objects here and is configured
  from here over a connection that comes and goes; its site opens no port. New process `remote-system`, `LINK_*` settings,
  core migration 121.
- Notifications by email, Telegram and webhook (`docs/NOTIFICATIONS.md`): one message per problem, hold time, quiet hours, the
  day's summary, a backup person; who took a problem. `NOTIFY_SEND=off` keeps every message inside. Core migration 122.
- The interface explains itself: a quiet "?" on pages and popups opens a short card with a link into the guide
  (`scripts/help-check.mjs` checks the topics in four languages).
- Saved states (Service -> Database): applied row by row in one transaction, the roles and the Dashboard included; kept in
  their own volume (`api-system-stamps`).
- Dashboard components: the shared tabs `ViewTabs`, a component's own title and settings form.
- Energy field: the batteries' monitor - cycles, measured capacity and efficiency, time to replacement, warnings - and four ways
  the units share the work (`setBatteryUse`). New table `battery_health` (core migration 120).
- Energy field: a battery's own `socMaxPct` and `loadShare`; the outage reserve holds for the array as a whole (batteries that
  differ pulled it below the reserve); the Energy Ledger plans up to what the units together reach.
- The guide: "Errors and fixes" - every message a person meets and what to do about it, in four languages.
- `make up` / `make up-all` make `.env` with random secrets on a clean checkout (`make env`); before, the API, the
  orchestrator and the interface-service did not start until `SERVICE_API_TOKEN` was filled by hand. A project made
  with `make new-project` gets the same.
- `make up` / `make up-all` check the host ports before the build (`scripts/check-ports.sh`: the port and the setting to
  change) and end with the address and the sign-in once the services answer (`scripts/wait-ready.sh`; a target project's
  `make up-all` too).
- `CONTRIBUTING.md`, `SECURITY.md`, the issue and pull request templates.
- The weather forecast of a place just set is fetched within 10 seconds (was up to a minute).
- The guide: "Your first system" step by step; screenshots of the forms on every page.

## 2.0.0 - Rasbora (2026-12-30)

The platform is called Rasbora now, inside as well: hence the major version. How it works did not change; a project built on
1.x needs the steps below once.

### Moving a project from 1.x

Try it on a copy of the project with simulated devices first.

1. Back up both databases: the project's (`pg_dump -Fc`) and EdgeX's (`edgex_db` in the `edgex-postgres` container).
2. Take the tag `v2.0.0` of the core (GitHub sends the earlier repository address on to `anatolii-semochko/rasbora`).
3. `.env`: `NEXUS_EDGE_SOURCE_PATH` -> `RASBORA_SOURCE_PATH`, `NEXUS_EDGE_VERSION` -> `RASBORA_VERSION=2.0.0`, drop
   `EDGEX_DEVICE_SERVICE_NAME`. Leave `POSTGRES_DB`, `POSTGRES_USER` and the RabbitMQ user as they are: they belong to the
   data you already have.
4. `docker-compose.yml`, `docker-compose.edgex.yml`, `Makefile`, `apps/ui/Dockerfile`: carry over the changes of
   `templates/target-project/` between the two tags - `git diff v1.1.0 v2.0.0 -- templates/target-project`.
5. Your packages: imports from `@nexus-edge/...` -> `@rasbora/...`; in `extra-res/` the profile names
   `NexusEdge-...` -> `Rasbora-...`, your devices' `profileName:` with them.
6. If you change the compose project's `name:` too, run `../rasbora/scripts/rename-stack.sh <old> <new>` before the first start -
   otherwise Docker starts the stack with empty volumes. Keeping the name - nothing to do.
7. `make up-all`. The migrations and EdgeX's records are brought over at the start. Everyone signs in once again.

The way back: the previous tag, the previous files of the project and both databases from the copies.

### Changes

- **A new name: Rasbora** (2026-12-28), formerly Nexus Edge. What people read changed - the interface, the
  documentation, the assistant, the names in the protocols (the OPC UA namespace `urn:rasbora`: set `OPCUA_NAMESPACE_URI` to keep the earlier one for existing clients). The checkouts' folders are `rasbora`,
  `rasbora-aquarium`, `rasbora-site`, `rasbora-smart-home` in every path here; a checkout under its earlier name works on, with the paths in
  its `.env`.
- **Containers, volumes, images** (2026-12-30) - the compose projects are `rasbora`, `rasbora-<project>` (were `nexus-edge...`), the ready images
  `ghcr.io/<owner>/rasbora-*`. Docker names a stack's volumes after its project, so `make up` / `make up-all` first run
  `scripts/rename-stack.sh <old> <new>`: the old stack is stopped, its volumes are copied and compared, the old ones stay
  as the way back. Starting with `docker compose` by hand - run the script first, or the stack starts empty.
- **The EdgeX profiles and the device-service** (2026-12-30) - `NexusEdge-*` are `Rasbora-*`, `device-nexus-edge` is `device-rasbora`. The compose
  service `edgex-names` renames them in EdgeX's own database before its services start; the devices keep their ids and
  states. In a project built on Rasbora: rename the profiles in its `extra-res/` (and `profileName:` in its devices), take the
  service and the `depends_on` / `labels` of EdgeX's services from the template's `docker-compose.edgex.yml`, drop
  `EDGEX_DEVICE_SERVICE_NAME`.
- **The new name inside, to do in a project built on Rasbora** (2026-12-30) - `NEXUS_EDGE_SOURCE_PATH` / `NEXUS_EDGE_VERSION`
  are `RASBORA_SOURCE_PATH` / `RASBORA_VERSION`; the packages `@nexus-edge/*` are `@rasbora/*` and the Docker build context
  `nexus-edge` is `rasbora` - change both in the project's `apps/ui/Dockerfile` and `docker-compose.yml`. The whole system's
  assistant is the instance `rasbora` (was `nexus-edge`; migration 119 moves its settings, conversations and tokens - the
  tokens stay valid). The session cookie is `rasbora_session`: everyone signs in once again. The filters and the theme kept
  in the browser are moved over.
- **The assistant sees a large site whole** (2026-12-30) - its overview named every node first and was cut before the processes on a
  site of 150 nodes: "everything is unknown", and a node's id taken for a process's. Now - the processes, what needs attention, the
  nodes counted by type and the ones that stopped answering. It finds a rule that is a setting on its default value, and
  says plainly what no package covers.
- **A node with a buzzer can be added again** (2026-12-30) - the type `active-buzzer` had no EdgeX profile in the Library, so
  registering such a node (an aquarium's, for example) failed; a test now checks every type a core node declares.
- **Energy prices never overlap** (2026-12-29) - the fallback source's hourly prices were written over stored quarters, and the
  plan counted those hours twice. They are no longer written over finer ones; the days already stored are cut on reading.
- **A device that comes back gets its current value at once** (2026-12-28) - in both modes: a value set by hand
  survives a node's restart, one released while the node was away doesn't linger. A manual value is also repeated every
  `MANUAL_REASSERT_MS` (60 s); an automatic one is written only while its process runs (`AUTO_VALUE_FRESH_MS`).
- **A release to AUTO no longer repeats a dose** - a timed output (a dosing pump, a valve) got its last automatic
  window again; now it is switched off and waits for its process. Types and devices whose write is an action:
  `writeIsAction` / `releaseValue` in `library.json`.
- **An AI proposal expires, and is checked again before it is applied** (2026-12-28) - a command waits 15 minutes, a
  setting a day. On Accept the system reads again the readings the proposal stood on, the process's state and its
  alarms: something changed - the card shows what, and the person applies it anyway or rejects it.
- **Limits for the AI** (2026-12-28) - per process and setting: from, to, the largest step in one change, or not for the
  AI at all; narrower than the package's range and only for the AI, whichever assistant asks (Service -> Config -> AI ->
  Limits).
- **Lost samples are counted** (2026-12-29) - a CANopen node may number its samples and name each of its starts; after a
  lost connection Nodes shows how many samples didn't arrive and whether the node restarted. The weather node
  (firmware 2.1, not tried on a board yet) and the emulated compressor do; the emulator can now cut a node's cable.
- **The version in `package.json` follows the releases** (2026-12-30) - it had stayed 0.1.0 through 1.0.0 and 1.1.0, so a
  project's `make check-version` never warned. Set `RASBORA_VERSION` in the project's `.env` to the version you run.
- **The assistant doesn't stop at a wrong name** - the tools `process.metrics` and `config.get` say what to ask next,
  and give the defaults of a config section nobody has changed yet.

## 1.1.0 - the metal shop, the Control Node, the light on CAN, public readiness (2026-12-13)

### The metal shop (a new example site)

- **The metal-shop package** - the shop's 3D plan with each zone's gauges, outlines,
  status lamps and its own popup; the anodizing line (baths, hoist, rectifier), the
  drying oven, QC and packing, the shop utilities (compressor, chiller, DI water), the
  blanks and CNC machining with OEE, the chemistry and wastewater zone
  (`chem-wastewater`, node type `chemical-tank`) and the shop's live summary.
- **Live pictures** - the hoist on its timeline, the CNC doors and heads, the band saw,
  the people at work (the operator, the line worker with his cart, the packer), the
  units' action panels, orders, analysis popups (efficiency, utilisation,
  maintenance, consumption) and a showcase pace round the clock.
- **Energy and AI** - the baths heated by the electricity's price rank, the shop as a
  load of the site with its 15-minute peak; AI tools `metalShop.shift`,
  `metalShop.batch`, `metalShop.anomalies`; the guide's factory module page.

### Hardware

- **The Control Node published** - the board's KiCad design, Gerbers, BOM and
  firmware README; the INA226 power monitor and a fan with its failsafe.
- **CAN per device** - a device's transport may set its own CAN ID and byte offset
  over the profile; a leading-byte prefix selects frames that share an ID; the codec
  reads and writes Uint8 / Uint16 / Int16 (the aquarium's light node on the real
  board).

### The platform

- **Public readiness** - the default theme from the stack, the guests' visits for
  the administrator (Logs -> Visits) and the Umami tracker, sign-in limits, a lighter
  start of the UI.
- **Records kept** - AI conversations, reports, a person's commands and API errors
  in the database; the server's backups in Service -> Database.
- **The AI Assistant** acts through its account `ai-agent`'s own roles; a guest's
  conversation survives an off-topic turn; model calls retried; heating and weather
  AI tools.
- **Energy** - self-sufficiency from the own generation used ((PV + wind - export -
  curtailed) / load), shared by the energy field and the ledger; the heating planner's
  Balanced choice and making up a deficit.
- **The Energy Ledger's learning** - the forecast's corrections (the consumption by
  weekday-hour, the PV and wind factors) learnt against the forecast before them: they
  no longer cancel themselves every other round (the consumption fell 5-15 % short).
- **The interface** - tables fit a phone, a hover line and pulse dot on the charts,
  a title on every dashboard page, the batteries' chart both ways; the Simulator
  opens with `simulation.view` (the guest engineer and administrator roles); the new
  logo.
- **The guide** - the section pages filled with screenshots in four languages.

### Changed

- The API image on `node:22-alpine3.24` (postgresql16-client is gone from 3.25).

## 1.0.0 - the first public release (2026-11-12)

The open core of the platform, as the public demo runs it.

### The platform

- **One gateway** for every device and bus - EdgeX Foundry with a Go
  device-service (CAN through a `PhysicalTransport` interface, MQTT for network
  nodes, virtual devices for the simulation).
- **The model** - nodes and devices with their roles, every one physical or
  simulated and switched live; a model state validator refusing a physically
  forbidden state before it reaches the hardware; a node keeping its own safety
  limits with no link to the server.
- **Processes** on the orchestrator's tick - config sections checked against a
  JSON schema (a change made meanwhile by someone else refused, not
  overwritten), commands, metrics, warnings / errors / messages with levels,
  groups and the operator's sound and LED signalling; a process may act as a
  person.
- **History** - TimescaleDB series with continuous aggregates, logs with their
  authors, backups (system stamps) and restore.
- **People and access** - roles over objects (package instances) and sections,
  one permission catalog for the API, the UI and the AI, server-side sessions, a
  guest with its own roles and public links, service accounts.
- **The Dashboard** - a tree of folders, avatars and components per role;
  popups with the live status and charts, the Library model, the photo, the map;
  a target project's own components.
- **The interface** in English, Ukrainian, German and Spanish; light and dark;
  the user guide built in (one source with the site and the AI).

### The AI Assistant

- An assistant for the whole system and one per package instance - install,
  configure, watch, analyse, control, propose, report; Off / Confirm / Auto per
  area; scheduled runs (the day plans, the daily report).
- **MCP** for external agents - each token with its own service account whose
  roles decide what it reads and changes; every call logged; no raising its own
  rights.
- OpenAI, Anthropic or a local OpenAI-compatible model; keys encrypted; daily
  token limits per connection and per account; the usage by day (guests,
  schedules, people) in Logs -> AI usage.

### The Library (public packages)

- **Energy** - the energy field (PV, wind, batteries in groups, per-unit yield
  factors, strategies, island mode), the grid connection (day-ahead prices,
  limits), the energy ledger (the money by day and account, the day plan by
  prices and the forecast, similar days, tenants).
- **Heating** - heating control (heat pumps with staged starts, buffer tanks,
  rooms, SG-Ready from the ledger) and the heating planner (strategies against
  the prices and the sun).
- **Weather** - the station with the forecast.
- The AI analyzer, a threshold monitor example, the core's node types (heat
  pump, buffer tank, fan coil, power and grid meters, PV inverter, wind turbine,
  battery storage, weather node, alarm annunciator, control node, AI camera) and
  standalone devices.

### For target projects

`make new-project` - a project of its own on the core (its packages,
migrations, UI, AI manifests, its own guide pages merged into the guide);
`docs/CREATING_A_TARGET_PROJECT.md`.
