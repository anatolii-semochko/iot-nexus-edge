# AGENTS.md

Rules and context for anyone (human or AI agent) working in this repository.
Read this file before making changes. Keep it updated: whenever you add an
important service, module, component, or make an architectural change, update
this file and `README.md` accordingly.

See `docs/PROJECT_MASTER-1.1.md` for the full architecture vision,
`docs/DEVELOPMENT_LOG.md` for the dated history of how this platform got
to its current state and why, and `docs/CREATING_A_TARGET_PROJECT.md`
for the manual checklist to bootstrap a new project on top of this one
(section 31's extension points design).

Section numbers below have a few historical gaps (§8, §12, §14, §16, §18
don't exist) - some early sections were merged/reworked before this file
settled into its current shape, and the numbers were never backfilled.
Deliberately left as-is, not a sign anything is missing: "AGENTS.md
section N" is referenced ~190 times in code comments across this repo, so
renumbering (or splitting this file by domain, otherwise a reasonable
idea at its current size) would mean rewriting every one of those for a
purely cosmetic fix - not worth it.

---

## 1. Mandatory rules

- **All code, comments, identifiers and commit messages are in English.**
  Exceptions must be explicit (e.g. domain docs written for a Ukrainian-speaking
  team may stay in Ukrainian).
- **Never hardcode configuration values** (hosts, ports, credentials, limits,
  URLs, etc.) in source code. All configuration comes from environment
  variables (`.env`, see `.env.example`) or config files. Read config once at
  startup; do not scatter `process.env.X` reads across the codebase.
- **Everything is built and run inside containers.** Do not assume a local
  Node/pnpm toolchain — the only supported entry points are `make` targets
  wrapping `docker compose`. Dockerfiles are the source of truth for how a
  service is built and started.
- **Branch strategy:** `main` is always stable/deployable. All changes land
  via a branch + PR, and every merge into `main` must pass CI. No direct
  pushes to `main`.

## 2. Repository layout

```
apps/           deployable applications (orchestrator, api, ui)
packages/       shared libraries consumed by apps/plugins (empty for now)
plugins/        protocol/device-driver/UI/storage/AI plugins (empty for now)
devices/        device/node type definitions for physical & virtual devices,
                see section 7 (empty for now)
examples/       example configurations / usage (empty for now)
docs/           architecture vision (PROJECT_MASTER-1.1.md) and screenshots (images/)
```

This repo is the **platform only**. Domain applications (e.g. Smart House)
are separate repositories/projects built on top of this platform.

## 3. Tech stack (pinned)

- Node.js **22** (`.nvmrc`), TypeScript
- pnpm workspaces + Turborepo (monorepo)
- Fastify (backend HTTP), Pino (logging)
- PostgreSQL 16 (Device Registry persistence)
- Redis 7 (Dual Devices Model state store, plus the `state:*` last-known-value
  cache from section 9)
- RabbitMQ 4 (Event Bus — `nexus.events` topic exchange, see section 9),
  `amqp-connection-manager`/`amqplib` as the client
- `@fastify/websocket` (UI-facing realtime push, `apps/messaging-gateway`)
- React + Vite, based on CoreUI Free React Admin Template (`apps/ui`)
- EdgeX Foundry **Palau (4.0.2)**, no-security profile (see section 5)
- License: Apache-2.0. `apps/ui` includes third-party CoreUI template code
  under MIT — see `apps/ui/THIRD-PARTY-LICENSE-CoreUI.txt`.

## 4. Apps

- `apps/orchestrator` — Node.js Orchestrator. Owns automation/business logic,
  device lifecycle, command execution, plugin lifecycle. Does not talk to
  hardware protocols directly — nor to Postgres/Redis/EdgeX at all, only to
  `apps/api` (see section 10, "Processes / Orchestration", for its first
  real logic: a 1-second tick loop driving/monitoring processes).
- `apps/api` — Device API / local API. Internal domain abstraction over
  devices (normalization, validation, unit conversion, capabilities).
- `apps/ui` — local React web interface (CoreUI-based), must remain usable
  without any cloud dependency.
- `apps/device-service` — Go, EdgeX Device SDK. The custom EdgeX
  device-service from sections 5-6: hosts the bus transports (CAN, Modbus,
  MQTT) and the Virtual Node Runtime side by side, switching per device. Go,
  with its own `go.mod`.
- `apps/interface-service` — Go, its own `go.mod` (2026-12-18). Rasbora
  seen from outside: the Modbus TCP server of the modbus-server processes'
  export maps, the Sparkplug B edge nodes of the sparkplug-b processes and
  the OPC UA server of the opcua-server processes (see "The
  interface-service and the Modbus TCP server").
- `apps/messaging-gateway` — Node.js. The realtime messaging service from
  section 9: consumes the shared RabbitMQ event bus and fans events out to
  the UI over WebSocket. No database, no EdgeX client — deliberately the
  lightest process in the stack, isolated from Devices API's request/response
  load.

Each app builds and runs only via its `Dockerfile`, orchestrated by
`docker-compose.yml` (`apps/device-service` via `docker-compose.edgex.yml`
instead, since it is meaningless without the EdgeX stack it plugs into).

## 5. EdgeX Foundry integration

- Version: **Palau (4.0.2)**, `no-secty` (no-security) profile — security
  stack (API Gateway, Secret Store) is disabled since authn/authz for the
  platform itself is handled by our own layer (JWT/Casbin, see
  docs/PROJECT_MASTER-1.1.md section 16). Revisit before any external/production
  exposure.
- `docker-compose.edgex.yml` runs only the minimum core needed as a
  protocol/hardware abstraction hub: `core-metadata`, `core-data`,
  `core-command`, `core-keeper` (registry/config), plus their required
  dependencies (`core-common-config-bootstrapper`, EdgeX's own Postgres
  instance, and the Mosquitto broker `core-keeper` uses as its internal
  message bus). Demo/optional EdgeX services (device-rest, device-virtual,
  app-rules-engine, ekuiper rules engine, support-notifications,
  support-scheduler, edgex-ui) are intentionally left out.
- Config values (image tags, env vars) were taken from the official
  generated compose file at `edgexfoundry/edgex-compose`, `palau` branch,
  `docker-compose-no-secty.yml` — do not hand-edit EdgeX service definitions
  without cross-checking that source.
- **No official EdgeX device service exists for CAN bus.** The first
  physical driver (CANable Pro V1, USB-to-CAN) requires writing a **custom
  EdgeX device service** using the EdgeX Device SDK (Go). This is a
  standalone, non-trivial task — do not assume it comes "for free" with the
  EdgeX stack above. This same device-service also hosts the Virtual Node
  Runtime (per-device physical/virtual switch — see section 6), so it is
  needed earlier than the CAN hardware itself.

## 6. Dual Devices Model (core domain concept)

Data flow:

```
Physical Device -> Node -> Bus Transport (CAN first)  --\
                                                          >-- device-service --> EdgeX --> Device API --> Orchestrator <-> UI
Virtual Device  -> Virtual Node -> Virtual Node Runtime --/
```

The UI also reaches Device API directly (telemetry, and commands for devices
currently in `MANUAL`), and has a direct channel to the Orchestrator for
managing automation processes themselves (start/stop/pause scenarios and
workflows) — separate from per-device control.

**EdgeX has no native physical/virtual switching.** Every EdgeX device is
bound to exactly one device-service; there is no built-in way to swap a
device's backend at runtime. The switch is our own logic, implemented inside
the custom **device-service** (`apps/device-service`, Go, EdgeX Device SDK —
the same one required for CAN, see section 5): per device, a config flag
stored in the Postgres Device Registry (never hardcoded) selects whether
that device's I/O goes to a **PhysicalTransport** or to the **Virtual Node
Runtime**. Because a custom device-service has to be written from scratch
for CAN anyway, the Virtual Node Runtime lives in the same Go process rather
than as a separate bridge/service (e.g. no EdgeX `device-rest` plus a
separate simulator app) — one process, one language, less overhead on
constrained hardware (Raspberry Pi).

CAN is the first bus, not the only one planned (RS485, Modbus, MQTT are all
named in `docs/PROJECT_MASTER-1.1.md`), so "physical" is not synonymous with
"CAN": `internal/transport` defines a `PhysicalTransport` interface
(`Name/Read/Write/Close`), and `internal/transport/can` is its first
implementation. `internal/driver` holds a `map[string]PhysicalTransport`
keyed by name and never talks to CAN directly - each future transport is a
new package satisfying the same interface, plus one line registering it in
`driver.Initialize`. A device's resource-to-wire addressing (CAN:
arbitration ID + byte offset; Modbus: register address; MQTT: topic; ...) is
fundamentally different per transport and is not unified beyond this
Read/Write boundary - each transport package owns its own mapping.

Postgres is the source of truth for both flags, but the device-service
itself has no Postgres dependency: whatever provisions a device into EdgeX
(Devices API, eventually) writes them onto the device's own EdgeX protocol
properties at that time -
`protocols.backend.mode: physical|virtual`, and, for physical devices,
`protocols.transport.type` (e.g. `"can"`) naming which registered
PhysicalTransport serves it, plus that transport's own properties in the
same block (CAN: `bus`). The device-service only ever reads these back off
the device it was just handed by the SDK — see
`apps/device-service/internal/driver/backend.go`.

This physical/virtual flag is **config-time only, not a live UI toggle**.
Changing it means updating the device's Device Registry entry — deliberately
not a hot-swap. (Since 2026-12-20 the device's settings -> Connection write
it to core-metadata and the device-service takes it through UpdateDevice
without a restart - see "Device Registry writes"; still a commissioning
change, with a warning, never a toggle.) A device that is
physically active (e.g. a heater currently on) cannot be safely flipped to
virtual mid-operation without first forcing it to a known safe state, and
virtual-to-physical needs the same state resynced to real hardware first;
building that safety transition is real added complexity for a capability
nobody actually needs day-to-day (physical/virtual is a rare, deliberate
per-device commissioning decision, not something to flip repeatedly from the
UI). A cheap container restart is an acceptable cost for how rarely this
changes.

**Virtual Node Runtime**: the software model of a physical node/device, used
by the device-service when a device is switched to virtual. Written first,
before real hardware exists, and doubles as the reference implementation for
the STM32 firmware that eventually replaces it on real nodes — kept in Go
(not TypeScript) specifically so its logic stays close enough to embeddable C
to port cleanly. This supersedes the "Digital Twin" concept from
`docs/PROJECT_MASTER-1.1.md` section 8, which modeled simulation as an
alternate path around Device API/EdgeX rather than a backend swapped in below
EdgeX. PROJECT_MASTER is a versioned vision document and is not rewritten in
place for this kind of refinement — this file is the current source of truth
as the design evolves.

**Implementation status**: `apps/device-service` exists and works
end-to-end (`make edgex-up` registers it and its example device with
core-metadata; reads/writes round-trip through core-command). What's there
today is deliberately generic, since no real device type exists yet under
`devices/` (section 7):

- The Virtual Node Runtime (`internal/virtual`) is a plain get/set state
  store (`DeviceRuntime` interface, default `stateStore` implementation) —
  it echoes back whatever was last written or seeded, with no simulated
  dynamics. A concrete device type's own runtime (`devices/.../runtime/`)
  is meant to `Register` a richer implementation once one exists.
- The CAN transport (`internal/transport/can`, classic SocketCAN,
  Linux-only) is a real, working raw-frame send/receive primitive. The
  mapping from a device resource to bytes on the bus (`mapping.go`): an
  arbitration ID, a byte offset and the value type's length (Bool, Uint8,
  Uint16, Int16, Int32, Uint32, Float32) - from the profile's resource
  attributes, overridden per device by its transport's `canId` /
  `byteOffset` (`config.go`, 2026-12-06). A `prefix` (up to 2 leading
  bytes, `MaxPrefixLen`) selects among frames sharing an ID: the bus
  caches the latest frame per (ID, prefix) (`bus.go` `LatestWith`), a
  write prepends the prefix - e.g. one status frame per channel with the
  channel number in byte 0. No bit-packed (DBC-style) signals.
- The EdgeX SDK only calls `AddDevice` for a device new to metadata *this
  run* - a device that already existed from a previous run is silently
  reused without that callback firing again. Both backends must therefore
  be able to lazily initialize themselves from protocol properties alone,
  not rely on `AddDevice` having run: the CAN transport already does this
  (`ensureBus` opens lazily inside `Read`/`Write`); the Virtual Node
  Runtime's `EnsureDefault` is called the same way, from
  `HandleReadCommands`/`HandleWriteCommands` directly, not only from
  `AddDevice`. Found by actually restarting the service against an
  already-provisioned device, not by inspection - worth remembering when
  adding anything else that's set up "on add."
- `res/profiles/Rasbora-Example-{Temperature,Heater,Cooler,Switch}.yaml`
  and `res/devices/example-devices.yaml` are a smoke-test fixture, not a
  real device type — remove them once real device types are provisioned
  the intended way (via the Device Registry, not a static file baked into
  the service). (Split from one bundled `Rasbora-Example-Virtual.yaml`
  into these four single-value profiles by the 2026-07-28 Device/Node
  correction, section 30.)

Devices API contains:
- a command adapter translating high-level calls (e.g.
  `devices.aquarium.maintenanceNode.coValve.on()`) into node-level commands;
- the Dual Devices Model (below);
- the **Model State Validator** — an in-process module, not a separate
  service (it needs the same Redis-backed state Devices API already holds,
  and a safety check must not cross a network hop) — that rejects any
  command that would put the physical system into a forbidden combined state
  (e.g. heating and cooling active at once) before it is dispatched.

**Dual Devices Model**: holds every device as a logical software twin that
handles all device API methods. It is distinct from the Virtual Node Runtime
above: Virtual Node Runtime replaces the physical device at the
device-service/EdgeX boundary, while the Dual Devices Model is Devices API's
own state machine and command gate sitting above EdgeX, used for every
device regardless of whether it is currently backed by real hardware or the
Virtual Node Runtime.

- **States** (per device or system-wide): `AUTO` (orchestrator controls
  everything), `SERVICE` (orchestrator controls, except devices manually
  overridden from the UI), `MANUAL` (UI controls directly).
- **Persistence**: all device state (both values arriving from physical
  devices and values set by the orchestrator or UI) lives in **Redis**.
  On a state change, the Dual Devices Model persists it first, then Device
  API syncs it to the device via EdgeX (physical or virtual backend alike).
  If sync fails, or a scheduled consistency check finds a mismatch, an error
  is raised.
- Each device tracks an `AUTO`/`MANUAL` flag plus corresponding Redis
  values. Methods: `setActive(bool)` (orchestrator-driven),
  `setManualActive(bool)` (UI-driven manual override), `getActive()`
  (returns `valueManual` while in manual mode). The orchestrator keeps
  updating `valueAuto` in the background even while a device is in manual
  mode, so that value takes over immediately once the device returns to
  automatic control.
- Whether a device is physical or virtual is a per-device property owned by
  the device-service layer (see above), not a Dual Devices Model mode — the
  previously documented `dev`/`prod` mode split is dropped in favor of this
  per-device backend flag, a cleaner fit now that EdgeX is always in the
  path.
- This model is implemented first and used as the reference for the STM32
  node firmware that will follow.

**Implementation status**: the Redis-backed state described above exists
now (`apps/api/src/dualDevicesModel.ts`), keyed **per device**, not per
(device, resource) - a `AGENTS_TO_DO.md`-documented correction from 2026-07-28
(see section 30). The original design generalized this to `(device,
resource)`, reasoning that "a single-purpose device is just the case where
it happens to have one resource" - that framing had the entity boundary
backwards: a **Device is atomic** (one interface/protocol = one value,
`section 7`), and what were being called "resources" on one bundled device
(e.g. a temperature sensor and two relays sharing one EdgeX device purely
for demo convenience) were actually three separate physical devices that
had been incorrectly modeled as one. Redis keys: `dvm:{deviceId}:{mode,
valueAuto,valueManual}`.

**The value shown is held on the device** (2026-12-28, `apps/api/src/valueReassert.ts`): as a device comes back (its
EdgeX OperatingState UP - `edgexPushBridge.ts`) its current value is written at once, in both modes - released to AUTO
while it was away, it gets the AUTO value first, never the old override. An AUTO value only if its process wrote it
within `AUTO_VALUE_FRESH_MS` (150 s; longer than `ORCHESTRATOR_AUTO_REASSERT_MS`) - a stopped process's output isn't
switched on again. A MANUAL value is also written every `MANUAL_REASSERT_MS` (60 s) - a node restarted faster than its
heartbeat's timeout never shows as DOWN; an AUTO one the orchestrator repeats. Each time through the Model State
Validator, the state read before and after the write; not in `log_command` - nobody's new command.
**A write that is an action in itself** (`library.json` `writeIsAction`, `library_items.write_is_action`, migration 115:
`timed-output`, `pulse`, `result-receiver`; one device of an ordinary type - its capabilities' `writeIsAction`) is never
repeated so, and a release to AUTO doesn't give the last AUTO command again (it was a second dose): it writes the type's
`releaseValue` (`timed-output`: 0 - off now), or nothing. A project's own such type or device must say it.

- `PUT /devices/:id` (the UI write path) is `setManualActive`: any direct
  UI write both sets `valueManual` and switches the device to `MANUAL` — a
  UI write *is* what "MANUAL" means.
- `PUT /devices/:id/auto` is `setActive` — records `valueAuto`, but only
  reaches EdgeX while the device is still `AUTO`. First real caller:
  section 10's "Temperature Control" process.
- `POST /devices/:id/release` returns a device from `MANUAL` to `AUTO`,
  immediately pushing whatever `valueAuto` the orchestrator kept computing
  in the background — verified live (both before and after the
  per-resource → per-device correction): set `Cooler` active via `/auto`,
  override it `MANUAL` via the plain `PUT`, call `/auto` again (confirmed
  it does *not* reach EdgeX while `MANUAL`), then `release` (confirmed the
  backgrounded `valueAuto` takes over immediately).
- `GET /system/mode` derives the aggregate `AUTO`/`SERVICE`/`MANUAL` from
  the *full* device list in Postgres (not just whatever happens to have a
  Redis key) — a device untouched in Redis is implicitly `AUTO`, and
  omitting it from the count would wrongly report `MANUAL` after a single
  override among many devices (a real bug caught during testing, not
  hypothetical).
- The Model State Validator (section above) now reads the *other* device
  values it needs from this Redis state (via `resolveActiveValue`, falling
  back to a live EdgeX read only the first time a device is ever touched,
  then caching it as the initial `valueAuto`) instead of live EdgeX reads on
  every write — resolves the simplification noted when the validator first
  shipped.
- Not yet done: no consistency-check job reconciling Redis against EdgeX's
  actual state (the "if a scheduled consistency check finds a mismatch, an
  error is raised" part above). Cross-device rules **are** now possible
  (section 7) — that was the specific gap the per-resource model couldn't
  close, and closing it is what motivated the correction.

**Read-only devices have no Dual Devices Model state at all** - not a
third mode, an *absent* one. A pure sensor (e.g. `Temperature` on the
example thermal node, `Level` on the Light Regulator - section 7) is
declared `readOnly: true` in `devices.capabilities` (Postgres, a flat
object now, not an array - section 7); `GET /devices/:id` then omits its
`dualState` entirely rather than defaulting to `AUTO` (a device nothing
ever commands isn't meaningfully "automatic"), and `PUT /devices/:id` /
`.../auto` / `.../release` all reject it with 400 - there is no `MANUAL`
to enter or `AUTO` to return to. The EdgeX device profile for such a
device still declares its resource `RW`, not `R` - EdgeX itself refuses
writes to an `R` resource outright (405), which would make it impossible
to ever push a new reading through core-command at all. Devices API is
what actually enforces "no ordinary command surface for this device", via
a separate dev-only path: `PUT /devices/:id/simulate` writes straight to
EdgeX core-command, bypassing the Dual Devices Model entirely (mirrors a
physical sensor producing a new value on its own), and publishes it
exactly like a controllable device's write does
(`dualDevicesModel.publishReading` - `state:*` cache + `nexus.events`, see
section 9), just without a mode/valueAuto/valueManual - a plain `{value,
timestamp, source}`. `publishReading` deliberately does **not** log to
`log_device` anymore (section 22/29/30) - the old unconditional "log every
tick" behavior was removed outright in the same 2026-07-28 correction, by
direct instruction; a future configurable process decides what/when to log.

## 7. Node & Device entities, `devices/` layout

**Entities**: `Node` and `Device` are both first-class, persisted in the
Postgres Device Registry.

- `Device` always registers in the Device Registry. `Device.nodeId` is a
  nullable FK: a device attached to a node (e.g. a sensor/actuator behind an
  STM32 node on the CAN bus) references it; a directly-connected device
  (e.g. a standalone USB sensor) has no node and declares its own
  bus/transport binding directly.
- `Node` is its own Registry row, not just a config grouping — identity,
  location, bus/transport binding, health and heartbeat belong to the node
  itself, independent of any single device behind it.

**`devices/` holds device-*type* definitions (design-time, versioned in
git), not device *instances*.** An instance is a Postgres Device Registry
row (id, location, current state) that references a type by name — same
split already implied by the `Type`/`Driver` fields in the Device Registry
example in `docs/PROJECT_MASTER-1.1.md` section 6.

Layout (revised 2026-08-01, section 32's Library Catalog decision - see
below for what changed and why):

```
devices/
  nodes/
    <node-type>/                     e.g. aquarium-maintenance-node
      node.yaml                      node identity schema, bus binding,
                                      defaults, and a `supports:` list of
                                      device-type names this node type is
                                      typically paired with (a reference,
                                      not physical folder nesting)
      safety.yaml                    CROSS-DEVICE forbidden-state/interlock
                                      rules for this node type's typically-
                                      paired devices (nodes.forbidden,
                                      Postgres) - see below, added 2026-07-28
      firmware/                      shared STM32 project for the node (main,
                                      build)
      category.json / <icon>         optional - only if this node type also
                                      acts as a Library Catalog category
                                      (arbitrary nesting under nodes/ or
                                      standalone/, section 32)
      library.json                   Library Catalog descriptor for this
                                      node type itself - {id, name,
                                      description}, `id` developer-assigned
                                      once, never changes (section 32)
  standalone/
    <device-type>/                    e.g. co-valve - every Device type
                                       lives here now, independent of any
                                       Node (section 32) - own bus binding
                                       lives in contract.schema.ts, own
                                       safety.yaml IS the final word for
                                       any rule that's genuinely about this
                                       device alone
      contract.schema.ts              single capability/type contract (sensors,
                                       actuators, commands, units) — source of truth
                                       that the UI, Virtual Node Runtime and Devices
                                       API normalization are checked against
      edgex-device-profile.yaml       EdgeX Device Profile (one resource - a Device
                                       is atomic, exactly one value)
      safety.yaml                     this device type's OWN forbidden-state
                                       rules, if any; a rule between this device
                                       and another belongs on whichever node
                                       type's safety.yaml documents that pairing
                                       (nothing else reads this file across
                                       device types)
      runtime/                        Virtual Node Runtime module (Go), mirrors
                                       the STM32 behavior (optional - absent
                                       where nothing beyond the generic Virtual
                                       Node Runtime is needed)
      firmware/                       STM32 driver module for this device type
                                       (every standalone device type needs its
                                       own - there's no node-level project to
                                       be included into)
      ui/
        control/                      production control/visualization component,
                                       integrated into the main UI
        simulator/                    dev-mode panel: shows internal state, allows
                                       overriding sensor values for testing
      config/
        default-state.yaml            initial virtual state + tunables (no hardcoded
                                       values)
      docs/
        README.md
        schematics/
      tests/
      CHANGELOG.md                    hardware/firmware revision history for this
                                       type, since it will drift from the original
                                       definition over time
      category.json / <icon>          optional - only if this device type also
                                       acts as a Library Catalog category
      library.json                    Library Catalog descriptor - {id, name,
                                       description}, `id` developer-assigned
                                       once, never changes (section 32)
```

**2026-08-01 correction (section 32):** `devices/nodes/<node-type>/devices/`
(a device type physically nested inside its node type's own folder) is
gone - every Device type now lives under `devices/standalone/`
unconditionally, whether or not it's typically used with a Node. A node
type declares which device types it's typically paired with via a
`supports:` list in its own `node.yaml` (a reference by name, checked by
nothing at runtime - purely informational for the Library Catalog), not
by owning a copy of that device type's folder. This was forced by the
Library Catalog's own requirement that a Device and a Node be independently
browsable/movable/categorizable (moving a Device into a new category
folder must never require touching any Node's folder, and vice versa) -
also the point that a device type in principle could be reused by more
than one node type, which physical nesting under exactly one node
couldn't represent anyway. `devices/nodes/example-thermal-node/` (added
2026-07-28, section 30) - its four device types (`temperature`, `heater`,
`cooler`, `switch`) moved to `devices/standalone/` accordingly, with the
actual Heater/Cooler interlock rule staying on the node type's own
`safety.yaml`/`nodes.forbidden` (unaffected - that was always about a
physical assembly, section 30 already got this half right), not
duplicated into either device type's.

`devices/standalone/actuator/light-regulator/` and
`devices/standalone/speaker/active-buzzer/` are real device types
built to this layout - `runtime/`
and `firmware/` are deliberately absent for both (nothing for either to
add over the generic Virtual Node Runtime yet, no hardware to target),
everything else (`contract.schema.ts`, `edgex-device-profile.yaml`,
`safety.yaml`, `config/default-state.yaml`, `docs/`, `tests/`,
`ui/control`, `ui/simulator` where applicable, `CHANGELOG.md`) is present
and real.

**Implementation status**: the Postgres side of the Device Registry exists
now (`apps/api/migrations`, `node-pg-migrate`) - `nodes` and `devices`
tables, run automatically on every `apps/api` container start (idempotent;
node-pg-migrate tracks what's applied). `devices.capabilities` is a **flat
object** (`{edgexResource?, readOnly?, min?, max?, step?}`, not the array
of named resources this used to be, section 30) - a Device is atomic, so
"0 or 1 resource" collapsed to "0 or 1 value directly on the row".
`edgexResource` is which EdgeX deviceResource/command name this device's
single value is called under - an internal detail of talking to EdgeX
(`apps/api/src/edgex.ts`), not a client-addressable dimension - there is no
`.../resources/:name` anywhere in the URL space anymore. `forbidden` moved
off `devices.capabilities` entirely, onto `nodes.forbidden` (an array of
`{when: {device, equals}, conflictsWith: {device, equals}}`, `device`
being a name resolved within that same node) - the richer
`contract.schema.ts` contract described above exists per device type today
but nothing reads it across a process boundary yet, kept in sync by hand.
`devices.edgex_device_name` is how a registry row optionally links to an
already-provisioned EdgeX device - there is still no write-side
provisioning flow (registering a Postgres row does not create the EdgeX
device, or vice versa; every device type so far was wired up the same
manual way - a static `apps/device-service/res/devices/*.yaml` entry plus
a Postgres seed migration).

`apps/api` exposes this over HTTP: `GET /nodes`, `GET /nodes/:id` (registry
only), `GET /devices` (registry rows plus, for any with an
`edgex_device_name`, that device's live `operatingState`/`adminState` from
one core-metadata call; `?live=false` - the registry rows only, without the
EdgeX call and the overdue snapshots, for a process mapping its devices -
2026-11-06), `GET /devices/:id` (registry row plus the device's
live `value`/`valueType`/`units`, read from EdgeX core-command - for a
virtual / simulated device the value is the API's cache, EdgeX gives the type
and the units (2026-11-05) - and - for a
*controllable* device only - its Dual Devices Model `dualState` - see the
read-only-devices note in section 6), `PUT /devices/:id` (Model State
Validator, then proxies the write to EdgeX core-command; used by the UI's
dev simulator page for controllable/actuator devices), `PUT
/devices/:id/auto` (orchestrator-driven, `setActive`), `POST
/devices/:id/release` (`MANUAL` back to `AUTO`), and `PUT
/devices/:id/simulate` (the equivalent of the plain write for `readOnly`
sensor devices - section 6). None of these take a `:resource` URL segment
anymore (section 30) - each Device has exactly one value.

EdgeX numeric readings need normalizing before they're usable: `apps/api/
src/edgex.ts` parses every Int*/Uint*/Float* reading's `value` (EdgeX always
sends these as strings, and Float32/64 always in scientific notation post-v2
- e.g. `"2.15e+01"` - there is no server-side config to change this anymore)
into a real JS number once, at the boundary, rather than leaking EdgeX's
wire format to every consumer (UI tables, the live WebSocket overlay, the
Light Regulator's slider). Found and fixed alongside a matching Go-side gap
in `apps/device-service`: `internal/driver/codec.go`'s `toInt64` only
accepted the native Go types a fresh YAML-seeded value arrives as (`int`,
`int64`, `float64`) - a resource written once and then read again arrives as
whatever type the Virtual Node Runtime's state store had already coerced it
to (`int32`/`uint32`/`uint64` for `Int32`/`Uint32` resources), which
`toInt64` rejected outright. Never surfaced before because no `Int32`/
`Uint32` resource existed to round-trip through it until the Light
Regulator's `Level` resource did.

**Model State Validator** (`apps/api/src/validator.ts`) sits in front of
that write path. Rules are declared per **node** in `nodes.forbidden`
(Postgres) - `{ when: { device, equals }, conflictsWith: { device, equals
} }`, `device` a name resolved among that node's own devices - and
rejected writes get a `409` with a reason. **Cross-device now, not
cross-resource on one device** (section 30, 2026-07-28 correction) -
originally declared per-device as `devices.capabilities.forbidden` with
`{resource, equals}` pairs, back when Heater/Cooler were (incorrectly)
resources on one bundled device; moved to the node the moment they became
the two separate devices they always physically were. The example thermal
node's `Heater`/`Cooler` interlock (section 6's running example - "heating
and cooling must never be active at once") is the rule that motivated
both the original mechanism and this correction, still real and tested
either way. One simplification still true after the correction: the
validator re-reads the *other* device's current value via
`dualDevicesModel.resolveActiveValue` (Redis-cached, section 6) rather
than a live EdgeX read on every write - resolved in the original
implementation, unaffected by this one.

`apps/ui` has a first "Devices" section: Nodes list, Devices list, a generic
device detail (production-style, read-only), and a Dev Simulator page
(virtual devices only, one row per device, override column per device).
Since a Device carries exactly one value (section 30), there is no longer
a per-device resource table to sort or reshuffle - both detail views show
a single value directly. Each dispatches to a device type's own
`ui/control`/`ui/simulator` component when one exists (`DEVICE_TYPE_CONTROLS`
/ `DEVICE_TYPE_SIMULATORS` maps, keyed by `device.type` - flat now, no
resource-name sub-key, since there is only ever one value per device -
today the Light Regulator's `ui/control`+`ui/simulator` and the Active
Zummer's `ui/control`), falling back to the generic row otherwise. The Dev
Simulator's override column is instant - no "Set" button - for `Bool`
(checkbox, decided by the device's live `valueType`) and any
device-type-specific control (e.g. the Light Regulator's slider, debounced
150ms so dragging doesn't flood the API); a `NumericStepper` component
(`apps/ui/src/views/devices/NumericStepper.jsx`) is the +/- control for
anything else (e.g. `Temperature`) - no free-text input at all (an earlier
version had one, gated on matching an exact signed two-decimal pattern
before "Set" would even enable, which was confusing enough to remove
entirely), each button commits immediately. A quick click steps once;
holding past 1 second starts auto-repeating every 50ms until released
(standard spinner-control behavior), with a `window`-level
`pointerup`/`pointercancel` listener as a safety net so a release outside
the button - a real drag off the edge, not just a testing artifact - can't
leave the repeat running forever. Callers can optionally pass `min`/`max`
to clamp the value (unbounded by default); `ResourceMonitorPanel.jsx`
passes `min={0} max={100}` since its thresholds are percentages (unrelated
homonym - CPU/RAM/disk, section 21, not a Device at all) - a held repeat
that hits the clamp stops itself rather than continuing to fire identical
commits for as long as the button stays down. Each row also shows an
"Auto value" column next to "Current value" (both turn red on mismatch)
for controllable devices, and renames "Release to Auto" to "Auto", shown
only while a device is actually `MANUAL`.

`devices/` device-type components are imported straight into `apps/ui` from
outside its own package (`import ... from
'devices/standalone/actuator/light-regulator/ui/simulator/LightRegulatorSimulator.jsx'`)
via a `'devices/'`
Vite resolve alias (`apps/ui/vite.config.mjs`) pointing at the repo-root
`devices/` folder, which also needs `COPY devices devices` added to `apps/
ui/Dockerfile`'s build stage to be present in the build context at all.
Because `devices/` sits outside `apps/ui`'s own `node_modules` chain (pnpm's
strict, non-hoisted layout), plain Node resolution would never find `react`
from a file there - two more aliases pin bare `react`/`react/*` imports to
`apps/ui`'s own copy specifically so a device-type component shares the
same React instance as the app importing it, rather than failing to resolve
at all. These device-type components are intentionally "dumb": plain
controlled components (`value`/`min`/`max`/`onChange` props, Bootstrap
utility classes for styling since CoreUI's global CSS is already loaded
app-wide - no `@coreui/react` import, which would hit the same
cross-package resolution problem `react` does) with zero knowledge of HTTP -
`apps/ui` owns fetching and writing, they only render and report
interaction.

## 9. Messaging Service (Event Bus + realtime UI push)

The "message service between physical devices, the orchestrator and the UI"
named in the original project brief. Reuses **RabbitMQ** (already deployed,
already named "Event Bus" in section 3) rather than adding a second broker -
`apps/api` publishes, `apps/messaging-gateway` is today's only consumer,
fanning events out to UI WebSocket clients.

**Exchange and routing keys**: one topic exchange, `nexus.events`, durable.
Routing key shape: `<domain>.<entityId>.<eventType>` — today only
`device.<deviceId>.updated` exists (published by `dualDevicesModel.ts` —
see below). No `<resource>` segment anymore (section 30, 2026-07-28 - a
Device is atomic, one value, nothing left to name). `node.<id>.heartbeat`
and `system.mode.changed` are reserved shapes for later, not implemented
yet.

**Envelope** (JSON body of every message): `{ domain, entityId, value,
mode, valueAuto, valueManual, timestamp, source }` — one flat shape for
every event type, deliberately not modeled per-event-type since nothing so
far needs it. No `resource` field (section 30).

**Publish side** (`apps/api/src/messaging.ts` + `dualDevicesModel.ts`):
every `setActive`/`setManualActive`/`release` call ends by publishing the
device's new effective state and refreshing a Redis cache key,
`state:{deviceId}` → `{ value, mode, valueAuto, valueManual, updatedAt,
source }` (no `:{resource}` suffix, section 30). This is a **separate key
from `dvm:*`** (section 6) —
`state:*` has **no TTL**: it is last-known-value state, valid until the next
write, not a liveness/heartbeat signal. There is no heartbeat producer
anywhere yet (`apps/device-service` doesn't emit one), so a TTL-based
"device went silent" signal is future work, not implemented — do not assume
`state:*` expiring means anything yet. Publishing is best-effort: a
RabbitMQ/Redis hiccup on this path is logged and swallowed, never allowed to
fail the device write it rides along with.

**Consume + fan-out side** (`apps/messaging-gateway`): a deliberately thin
service — no Postgres, no EdgeX client, only `ioredis` (read-only, for the
snapshot) and the RabbitMQ client. Binds **one** exclusive, auto-delete
queue to `nexus.events` with `#` (everything) — per-client filtering by
routing-key pattern happens in-process (`topicMatch.ts`, reimplementing
RabbitMQ's own `*`/`#` wildcard semantics) rather than one RabbitMQ binding
per WebSocket client, so the exchange/queue topology never changes as UI
clients connect and disconnect. `GET /ws?topics=<comma-separated patterns>`
(default `#` if omitted): on connect, immediately sends `{type: "snapshot",
events: [{routingKey, event}, ...]}` from the `state:*` cache filtered to
the requested patterns, then streams `{type: "event", routingKey, event}`
for every subsequent bus message that matches — each `event` is always the
same envelope shape (section above) whether it came from the snapshot or
the live stream, so a client only needs one code path to handle both. Both
`apps/api` and `apps/messaging-gateway` use
`amqp-connection-manager` (not bare `amqplib`) specifically for its
auto-reconnect — verified live by restarting the `rabbitmq` container under
a connected gateway and API: both logged "disconnected" then "connected"
within seconds, no restart of either Node process needed, and a write made
right after reconnection still published and arrived over the socket
correctly.

**Access model**: deliberately not built yet. Every service authenticates to
RabbitMQ as the single existing user (`RABBITMQ_DEFAULT_USER`/`_PASS`) — no
per-role RabbitMQ permissions, no per-user topic ACL. This is fine while the
platform has no multi-user auth at all (JWT/Casbin is still an unstarted,
separate item from `docs/PROJECT_MASTER-1.1.md` section 16); revisit
RabbitMQ vhost permissions and gateway-side topic ACLs once that layer
exists, rather than building access control here first.

**Considered and deliberately not chosen**: an MQTT retained-message
approach (redundant with the `state:*` cache above), NATS (RabbitMQ is
already deployed — switching now is pure churn), Centrifugo (a real
"batteries-included" realtime gateway with channels/presence/JWT built in,
but it solves a multi-user auth problem the platform doesn't have yet — the
thin custom gateway above is far cheaper for what's actually needed today;
Centrifugo remains a candidate if/when real multi-user auth lands), and
Socket.IO (an unneeded protocol layer over plain WebSocket).

**Implementation status / known simplifications**:
- No heartbeat producer exists anywhere — `node.*.heartbeat` is a reserved
  routing-key shape, not a real event yet.
- `apps/api` is the only publisher. **Update 2026-09-26:** a device's own
  push (MQTT nodes) is now bridged from EdgeX's bus into `nexus.events` -
  see section 80; everything below still holds for every other
  (polled/written) device. Otherwise nothing bridges EdgeX's own southbound
  device events into `nexus.events` yet, so a device's state only reaches
  the bus when something calls the Devices API's write path — a physical
  device changing state on its own (e.g. a sensor reading drifting, not
  commanded) does not yet produce a live event. EdgeX core-data can publish
  new readings to a configurable message bus (Redis pub/sub, MQTT, or NATS)
  as a northbound feature — bridging that into `nexus.events` via
  `apps/api` is the natural next step, but needs live verification against
  the actual Palau no-secty configuration before relying on it; not done,
  not assumed to work.
- `apps/ui` now consumes this WebSocket: `src/api/liveSocket.js` is one
  shared, lazily-opened, auto-reconnecting connection to the relative `/ws`
  path (nginx reverse-proxies it to `messaging-gateway`, same reasoning as
  the existing `/api/*` proxy — see `nginx.conf.template` and
  `vite.config.mjs` for the local-dev mirror). Its `subscribeToLiveEvents`
  listener receives `{routingKey, event}` for every message (snapshot
  entries and live pushes alike, same shape). `src/api/useLiveDevice.js`
  exposes `useDeviceLiveState(deviceId)` (flat `{value, mode, valueAuto,
  valueManual, timestamp}` overlay, no resource sub-key - section 30) and
  `useLiveConnectionStatus()` (for the small `LiveBadge` shown on the Device
  Detail, Dev Simulator, and Live Events pages). Device Detail/Dev Simulator
  patch live value/mode over whatever the initial REST `GET /devices/:id`
  returned, without touching the Dev Simulator's in-progress draft inputs.
  `views/logs/LiveEvents.jsx` (`/live-events`, moved into the Logs nav group
  - section 29) is a raw feed of every message the socket receives, newest
  first, with domain/entity/mode/source filters + free-text search (client-
  side over the buffer) and a user-picked buffer size (100/200/500/1000,
  section 29/30) - superseded the earlier fixed `MAX_EVENTS = 200` constant
  this note originally flagged as a placeholder.
- Every service shares one RabbitMQ user (see Access model above) — fine at
  today's single-tenant, no-auth stage.

## 10. Processes / Orchestration

`apps/orchestrator`'s first real logic — it was an empty `/health`-only
shell until this. A **process** is an automation unit: `START/PAUSE/STOP`
or `ON/OFF` (whichever apply — see `actions` below), optionally grouped for
the UI, optionally "permanent" (no actions at all — always running,
AGENTS.md's original "critical processes that can't be stopped").

**Where things live** (same split as devices — Postgres is the design-time
registry, Redis is live state that changes every tick):

- `processes` table (`apps/api/migrations`): `id, name, group_id, type
  (controllable|permanent), kind, actions text[], device_id, config jsonb`.
  `group_id` references `process_groups` (id, name) - a real, independently
  manageable entity, not a free-text column (section 19). `kind` is a
  discriminator (e.g. `resource-monitor`, `heartbeat-control`) selecting
  which control-loop function `apps/orchestrator` runs for it —
  `processRegistry` (a `Map<kind, runner>`, `src/processRegistry.ts`),
  populated by built-ins in `src/server.ts`'s `registerBuiltinProcessKinds()`
  and by a target project's own process plugins (`src/processPlugins.ts`,
  section 31's extension points) - not a fixed object literal any more.
  `config` is loose jsonb like `devices.capabilities` — shape depends on
  `kind`.
- Live state — **Redis**, in `apps/api/src/processRegistry.ts` (mirrors
  `dualDevicesModel.ts` in spirit, though its own storage shape changed in
  section 24): one hash per process, `process:{id}:public`, fields
  `status`/`critical`/`warning`/`metrics`/`messages` (`status` meaningless
  and never set for a `permanent` process). `setStatus`/`setCritical` are
  no-ops (no Redis write, no broadcast trigger) when the value already
  matches — the orchestrator calls both every tick regardless of whether
  anything changed, and a 1-second tick loop must not flood the fleet-wide
  broadcast (section 24) with identical triggers forever. This state no
  longer publishes onto `nexus.events` at all (section 24 pulled the whole
  `process` domain off that exchange) — see section 24 for where it goes
  instead and why.
- `apps/orchestrator` never touches Postgres/Redis/EdgeX directly — only
  the Devices API (`apps/orchestrator/src/apiClient.ts`), same principle as
  "does not talk to hardware protocols directly" (section 4), extended to
  storage too. Its own `config.ts` reaches `apps/api` via the docker-compose
  *service name* `api` (hardcoded, like `apps/ui/nginx.conf.template`
  already does) — not `API_HOST`, which is `api`'s own bind address
  (`0.0.0.0`) and isn't reachable from another container.

**Devices API surface** (`apps/api/src/routes/processes.ts`): `GET
/processes`, `GET /processes/:id` (registry row + live `status`/`critical`
merged in, like `GET /devices` does for EdgeX state), `PATCH
/processes/:id/config` (rejects `max < min`), `POST /processes/:id/action`
(only `ON`/`OFF` implemented — `START`/`PAUSE`/`STOP` are named in the
general concept but nothing uses them yet), `POST /processes/:id/critical`
(orchestrator-only — there is no "make critical" button in the UI).

**Temperature Control / Temperature Safety Monitor - moved to
rasbora-smart-home (AGENTS_TO_DO.md 2026-07-29 "chistiy proekt" decision).**
This repo's own `apps/orchestrator` no longer registers these kinds - the
seed migrations below are still present in this repo's history (gated
behind `SEED_DEMO_FIXTURES`, section 31) but the process CODE itself now
lives as `rasbora-smart-home/plugins/temperature-control/process.ts`,
the first real worked example of the process-plugin extension point.
Kept below (paths updated in-place where it matters) since the
*patterns* it illustrates - `sensorDeviceId`/`heaterDeviceId`/
`coolerDeviceId` role config, the on→off edge tracked in an in-memory
`Map`, the independent-safety-monitor shape, `linkedProcessIds` removal,
WEM producer wiring - are still exactly how a real process plugin looks
and behaves, just no longer bundled into this repo's own orchestrator by
default.

**The two seeded processes** (`apps/api/migrations/
..._seed-temperature-control-processes.ts`), group "Temperature Control".
Originally both against one bundled `example-virtual-sensor-01` device
(`Temperature`/`Heater`/`Cooler` as its three "resources"); since the
2026-07-28 Device/Node correction (section 30) each is a separate atomic
Device on one Node (`example-thermal-node-01`:
`example-temperature-01`/`example-heater-01`/`example-cooler-01`), and
`process.config`'s `sensorDeviceId`/`heaterDeviceId`/`coolerDeviceId`
(migration `..._add-device-roles-to-temperature-processes.ts`) is the role
→ deviceId mapping both processes below now read instead of a single
`process.device_id`:

1. **Temperature Control** (`controllable`, `ON`/`OFF`) — every tick while
   `on`: reads the sensor device's value, writes the heater/cooler devices
   via `PUT /devices/:id/auto` (`setActive` — the *first* real caller of
   that endpoint, dormant since the Dual Devices Model shipped).
   `Cooler = temperature > max`, `Heater = temperature < min`, written
   every tick unconditionally (matches `/auto`'s own documented intent —
   "the orchestrator keeps updating `valueAuto` in the background" — this
   is genuinely that background computation, not something to debounce).
   While `off`: does nothing further, **except once, exactly on the
   on→off transition** (tracked in an in-memory `Map` in
   `rasbora-smart-home/plugins/temperature-control/process.ts` — resets
   on restart, which is fine, nothing here needs to survive one), where it
   forces both actuators off — confirmed live: pushed temperature above
   `max` (`Cooler` turned on), flipped the process `OFF` (`Cooler` forced
   back to `false`), flipped back `ON`.
2. **Temperature Safety Monitor** (`permanent`, no actions) — independent
   of process 1, deliberately configured with a **wider** min/max than the
   controller (confirmed: independent values by design, a permanent
   monitor may have wider critical margins than the controller it watches,
   not a duplicate of the same numbers) — every tick: reads the three
   devices' values directly (the live EdgeX-reported values,
   not the Dual Devices Model's computed "active" value — the point is
   catching *actual* device-reported divergence), raises `critical` if
   temperature is outside its own range **or** `Cooler`/`Heater` are both
   `true` at once. That last check deliberately duplicates what the Model
   State Validator already forbids on the write path (section 6) — this is
   intentional defense-in-depth (a stuck relay or a bypass of the API
   wouldn't go through the validator at all), not redundant dead code.
   `critical` is raised for **this process's own id only** and clears
   itself automatically the instant conditions normalize (confirmed by
   design, not a latch requiring acknowledgment — a deliberate choice, not
   an oversight). Also emits `error`-type WEM entries for the same two
   conditions (`temperature_out_of_range`, `cooler_heater_conflict` -
   section 22), so they show up in the UI's message row, not just the
   boolean flag.
   **Previously** this also force-propagated its own `critical` onto the
   `temperature-control` process it watches, via `config.linkedProcessIds`
   (`[1, 2]` — both itself and the controllable process, so both rows
   highlighted). Removed — flagged by the user as a kludge from before WEM
   existed that didn't fit the intended architecture (a permanent
   monitor's own failure forcing an unrelated controllable process into
   critical as a side effect). `apps/api/migrations/
   ..._remove-temperature-monitor-linked-process-ids.ts` strips the now-
   unused key from the already-seeded row's config.

**UI** (`apps/ui/src/views/processes/ProcessesList.jsx`, nav "Orchestration
› Processes"): group/type filters, a table row per process — name, group,
status badge, right-aligned action buttons per `actions`, then the expand
chevron last (everything interactive pressed to the row's right edge,
chevron after actions, not before) — expanding a per-`kind` detail panel
below the row: `TemperatureProcessPanel.jsx`, shared by both temperature-\*
kinds since they look identical (`NumericStepper` — the same component Dev
Simulator uses — for `min`/`max` writing to the process's own config, not
a device; current temperature in large type, read from the sensor device;
big Cooler/Heater indicators, each reading its own device live, colored
only while active). Live `status`/
`critical` overlay via `useProcessLiveState`
(`apps/ui/src/api/useLiveProcess.js`) — same one-shared-subscription,
keyed-by-id pattern as `useDeviceLiveState` (section 9), reused rather than
reinvented.

A `critical` row (and its expanded panel row) gets `<CTableRow
color="danger">` — **not** a `className="bg-danger-subtle"`, which was
tried first and looked like nothing was happening at all (backend `critical`
was confirmed correct via direct API calls the whole time - this was purely
a rendering bug). CoreUI/Bootstrap tables resolve a row's background through
a `--bs-table-bg` CSS custom property that its own striping/hover machinery
also writes to at the `<td>` level; a plain `background-color` utility
class on the `<tr>` gets masked by that instead of showing through.
`CTableRow`'s own `color` prop (→ `table-danger`) is what actually sets
that variable correctly - worth remembering for any future
row-highlighting, not just this one. Action buttons also have a fixed
width (`ACTION_BUTTON_STYLE`) and track *which* action is in flight
(`busyAction`, not a shared boolean) - a button swapping its label for a
`CSpinner` used to change that button's own width, which changed the
Actions column's width for every row the moment any one row's button went
busy, reading as the whole table jumping.

**Not done / known limitations**:
- No heartbeat — the general process concept describes one, but neither
  seeded process needed it to be useful yet; still the same unimplemented
  gap noted for devices in section 9.
- `temperature-monitor`'s out-of-range check silently treats an unreadable
  `Temperature` (`NaN`) as "not critical" rather than failing safe — a real
  safety system should probably do the opposite; not fixed, called out
  explicitly rather than left quiet.
- `START`/`PAUSE`/`STOP` actions don't exist —
  `RUNNERS`/`IMPLEMENTED_ACTIONS` are small fixed maps, not a plugin system.
  A third `kind`, `resource-monitor`, now exists alongside the two
  temperature-\* ones — see section 21.
- No automated tests — verified live (docker compose, both directions:
  temperature swung out of range and back, process turned `OFF` mid-cooling
  and back `ON`), same testing posture as the rest of this codebase.

## 11. UI list tables: pagination, filtering and shared helpers

A universal, reusable pagination/filter toolkit for `apps/ui` table views,
modeled on the *architecture* (not the code — different stack: `fetch` not
axios, CoreUI free not `-pro`) of an existing reference project
(`sevenstime-backoffice`) the user pointed at for this purpose.

**Client-side, not server-side — deliberate, confirmed choice.** That
reference project paginates server-side (Symfony/Doctrine, `page`/`limit` →
`{items, total}`, a near-duplicate `COUNT` query per list). This platform's
list volumes are tens of rows (devices/nodes/processes on a single
Raspberry Pi), not thousands, and every list endpoint already returns its
full result set with no query params at all. Changing `GET /nodes`,
`/devices`, `/processes` (and a future `/users` endpoint, once UI
authorization — the next roadmap step — adds one) to `page`/`limit` +
`{items, total}` just to serve a row count that's currently
2–3 would be scope with no present payoff. Chosen instead: the API keeps
returning full arrays; a small client-side toolkit paginates/filters
in-memory. Revisit only if a list's real row count grows into the
hundreds+.

**Files** (`apps/ui/src/`):
- `hooks/useDebouncedValue.js` — generic `useDebouncedValue(value, delayMs)`.
  Standalone (not tied to a text input) so any rapidly-changing state can be
  debounced in one line instead of a page-local `useEffect`+`setTimeout`
  pair (which is what the reference project does inline in every view —
  factored out here instead).
- `hooks/usePagination.js` — `usePagination(items, { pageSize })` → `{ page,
  pageSize, totalItems, totalPages, pageItems, setPage, setPageSize }`.
  Operates on an already-filtered array; never touches filtering itself.
  `page` is clamped against the live `totalPages` on every read (not stored
  pre-clamped), so a filter/search change that shrinks the result set can
  never strand the view on a page number that no longer exists — no
  "reset page to 1 on filter change" boilerplate needed in the caller,
  unlike the reference project's manual `setCurrentPage(1)` in every filter
  handler.
- `components/table/TablePagination.jsx` — controlled, presentational:
  page-size `<select>`, "showing X–Y of Z" info, numbered `CPagination`
  controls (max 5 visible page numbers, sliding window). Owns no state —
  pair it with `usePagination` above. Splits the reference project's
  `PaginatorInfo`/`PaginatorControls` pair into one component since nothing
  here needs them separately.
- `components/table/TableSearchInput.jsx` — a `CFormInput` wired straight to
  `useDebouncedValue`; the raw keystroke value stays local (so typing never
  lags) and only the debounced value reaches the caller's `onSearch`.
- `utils/format.js` — `formatDateTime(iso)`, `formatRelativeTime(iso)` (`"5
  minutes ago"`, `"never"` for a nullish timestamp), `isStale(iso,
  thresholdMs)`. Pure functions, no API/state — display helpers for the
  `created_at`/`updated_at`/`last_heartbeat_at` columns Postgres already
  returns on every node/device row but that nothing rendered before this.
  `isStale` is intentionally unused for now — a staleness threshold would be
  a config value (AGENTS.md section 1: no hardcoded config in code), and
  there is still no heartbeat producer to make one meaningful (same gap
  noted in sections 9/10); wire it up once both exist instead of inventing a
  threshold now.

**Wiring a new list page** (the whole point — "universal, minimal glue"):
```jsx
const filtered = items.filter(/* page-specific predicate(s) */)
const { page, pageSize, pageItems, totalItems, setPage, setPageSize } = usePagination(filtered)
// render pageItems instead of filtered/items in the table body, then:
<TablePagination page={page} pageSize={pageSize} totalItems={totalItems}
  onPageChange={setPage} onPageSizeChange={setPageSize} />
```
Filter *predicates* stay page-specific (a text search, a dropdown, or both —
`ProcessesList` keeps its existing group/type `CFormSelect`s and adds a name
search on top) since what's filterable genuinely differs per table; only
the pagination mechanics and the search-input debouncing are shared.

**Already wired**: `views/devices/NodesList.jsx` (search across
name/type/location, `TablePagination`, new "Last heartbeat" column via
`formatRelativeTime`), `views/devices/DevicesList.jsx` (search across
name/type, `TablePagination`), `views/processes/ProcessesList.jsx` (kept its
group/type dropdowns, added a name search box, `TablePagination` — the
pagination hook is called unconditionally before the loading/error early
returns, since hooks can't follow a conditional `return`).

**Helper categories considered and deliberately NOT built yet** (surveyed
from the reference project so this list — not the code — could be reused;
described here precisely so a future session doesn't rebuild what already
exists above, or build these before they're actually needed):
- **Query-string builder** (`buildQueryString(params)`, dropping
  empty/null values) — the reference project gets this for free from axios;
  nothing in this codebase issues a GET with query params yet (pagination
  above is client-side). Build it the day a server-side query param
  actually appears, not before.
- **Global toast helper** (a `window.toast.{success,error,info}` API backed
  by one mounted component, decoupling "trigger a toast" from "render a
  toast") — the reference project uses this to toast from non-component
  code (API error handlers). Every toast in this codebase today is a
  page-local `CToast` (`ProcessesList.jsx`, `DevSimulator.jsx`) triggered
  from a component that's already rendering; no non-component call site
  exists yet to justify the indirection.
- **Currency/number formatting** — the reference project formats USD/token
  balances; there is no money/balance concept anywhere in this platform.
  Skip entirely unless one appears.
- **Permissions/roles helper** (a generic `roles()` hook reading many
  possible permissions, an `AccessDeniedBlock`) — UI authorization (section
  13) landed with only one meaningful role (`admin`) and a single inline
  check (`user.roles.includes('admin')`) everywhere it's needed — a generic
  multi-permission hook would be solving a problem that doesn't exist yet.
  (Superseded: the access rework added `access.js` `useCan` / `canOpen` -
  see the access section.)
- **`objectToFormData` / generic file-upload helper** — avatar upload
  (section 13) turned out to need only a single `FormData` + one `<input
  type="file">` call site (`UserForm.jsx`), not a reusable helper; revisit if
  a second upload flow appears.
- **`fetchErrorMessage`-style error normalization** — already effectively
  covered by `apps/ui/src/api/client.js`'s `request()`, which extracts
  `body.reason ?? body.error` from a non-2xx JSON response; no need to add a
  second, separately-named helper that does the same thing.

### Pages without a frame, table rows (2026-10-18)

- A page's own top card - the routed view's root `<CCard>`, a direct child
  of AppContent's `page-content` container - has no border, header band or
  side padding (`scss/style.scss`); the container has no max width and the
  wrapper is the body colour in both themes, so a page is one sheet aligned
  with the header. Cards inside a page keep their usual look. A new page
  keeps the convention: one `<CCard>` as its root, its title a `<strong>` in
  the card header.
- Every table drops the border under its last row (no opt-in class);
  badges in a table cell keep a 0.25rem gap below.

## 13. UI authorization (login, users, roles, avatars)

Login-gates the admin panel itself. 2026-10-17: **superseded by the access
control below** ("Access control - permissions, roles, scopes, sessions")
- every API route is now checked by one guard; the session is server-side
(2026-10-27); the JWT carries `{sub, username, sid, ctx?, guest?}` (no
roles). The text of this
section stays as the history of the first login step; where it disagrees,
the "Access control" section wins.

**Session mechanism** — one JWT, httpOnly cookie, no refresh token:
- `POST /auth/login` verifies `bcryptjs` against `users.password_hash`,
  signs a JWT (`{sub, username, roles}`, `@fastify/jwt`, `JWT_EXPIRES_IN`
  env, default `12h`) and sets it as an httpOnly, `SameSite=Strict` cookie
  (`rasbora_session`) — never readable from JS, so `apps/ui` never
  handles the token directly, only the `user` object the login/`/auth/me`
  response bodies return.
- No separate refresh token / Redis-backed session store — a expired
  session just means logging in again. Simpler, and there's no multi-device
  revocation requirement yet to justify the extra moving part.
- `requireAuth`/`requireAdmin` (`apps/api/src/auth.ts`) are the only two
  route guards in the codebase. `userRoutes` (`apps/api/src/routes/
  users.ts`) applies `requireAdmin` via a single `app.addHook("preHandler",
  requireAdmin)` at the top of the plugin — every `/users/*` route needs it,
  a per-route list would just be repetition. `authRoutes` only guards
  `GET /auth/me` (login/logout must work unauthenticated, obviously).
- `apps/ui/src/components/AuthGate.jsx` wraps the whole authenticated shell
  (the `*` route in `App.jsx`, around `DefaultLayout`) — calls `GET
  /auth/me` once on mount to recover a session across a page refresh (the
  cookie already rides along), redirects to `/login` on any failure.
  `views/pages/login/Login.jsx` no longer has a "Sign up" link/`/register`
  route — this is an admin-managed user model, not self-registration, and
  the old CoreUI demo `Register.jsx` page was deleted (dead code that would
  have actively contradicted this design if left in).

**Users** (`apps/api/migrations/..._create-users-table.ts`,
`routes/users.ts`):
- `users.roles` is a Postgres `text[]`, not a comma-joined string — the
  schema supports more than one role per user even though `admin` is the
  only role that means anything today (`ALLOWED_ROLES` in `routes/users.ts`
  is the single source of truth for what's valid; extending it later is a
  code change, not a migration).
- Two seeded, protected accounts (`..._seed-default-users.ts`, passwords
  from `ADMIN_DEFAULT_PASSWORD`/`SYSTEM_DEFAULT_PASSWORD` env, hashed at
  migration time — same "change-me placeholder in `.env.example`"
  convention as every other credential here, not a stronger generated-secret
  scheme, for consistency): `admin` (role `admin`, can never be deleted or
  deactivated) and `system` (no roles, can never be deleted, *can* be
  deactivated). 2026-10-11: `simulator` (the simulation's account) is
  protected the same way as `system`, seeded by
  `..._seed-simulator-user.ts` (password from `SIMULATOR_DEFAULT_PASSWORD`
  - required in every stack's `.env`; an existing `simulator` is kept).
  `PROTECTED_USERNAMES`/`NON_DEACTIVATABLE_USERNAMES` in
  `routes/users.ts` are the one place this is encoded — every response
  includes computed `deletable`/`deactivatable` booleans so `apps/ui` only
  ever disables buttons based on what the server already decided, never
  re-implements the rule.
- Passwords hashed with `bcryptjs` (pure JS, not native `bcrypt`/`argon2`) —
  deliberately, to avoid a native build toolchain (python3/make/g++) in the
  Docker build stage and per-architecture prebuilt binaries, given this
  platform's explicit Raspberry Pi target (section 1).

**Avatars**: `POST /users/:id/avatar` (`@fastify/multipart`, PNG/JPEG/WebP
only, size-limited by `AVATAR_MAX_SIZE_BYTES`) writes to
`config.uploads.avatarsDir` (`AVATAR_UPLOAD_DIR` env, a dedicated
`api-avatars` Docker volume — not baked into the image, survives rebuilds)
under a random filename (`${userId}-${uuid}.ext}`), never the client-supplied
name. Served back via `@fastify/static` at `/uploads/avatars/*` on the API
itself — reachable from the browser at `/api/uploads/avatars/*` through the
existing nginx `/api/` proxy (`apps/ui/nginx.conf.template`), no new nginx
location needed. Deleting a user or replacing their avatar unlinks the old
file best-effort (a missing file on disk never blocks the DB write).

**apps/ui**: session `user` lives in the existing generic Redux store
(`store.js`, `dispatch({type:'set', user})`) — the same pattern already used
for `sidebarShow`/`theme`, not a new Context/state library. `AppSidebar.jsx`
filters nav items flagged `adminOnly: true` (just the new Settings → Users
entry, `_nav.jsx`) against `user.roles` — cosmetic only, the real gate is the
server's 403; hiding the link just avoids showing signed-in non-admins a
link that would fail. `UsersList.jsx`/`UserForm.jsx` reuse the pagination/
search toolkit from section 11 (proof it's actually "minimal glue" per-page,
not just descriptive).

## 15. CoreUI demo scaffolding removed

The CoreUI Free React Admin Template `apps/ui` was bootstrapped from ships
with a full showcase of every component it offers (Base, Buttons, Forms,
Charts, Icons, Notifications, Widgets, Theme/Colors+Typography) plus an
"Extras" nav section (Login/404/500 shortcut links, an external link to
CoreUI's own docs site). None of it was ever real - it existed to demo the
template, not this platform - and none of it was reachable from anywhere a
real user would go. All of it is now deleted:

- `views/{base,buttons,forms,charts,icons,notifications,theme,widgets}/`
  (every file), `views/dashboard/MainChart.jsx`, and the `Docs*` support
  components (`components/DocsComponents.jsx`/`DocsExample.jsx`/
  `DocsIcons.jsx`/`DocsLink.jsx`) — confirmed via full-repo grep that nothing
  under `devices/`, `processes/`, `users/`, or `layout/` referenced any of
  it before deleting.
- Every corresponding `routes.js`/`_nav.jsx` entry, and the dead
  `AppHeader.jsx` cruft that came with them: a top-nav "Users"/"Settings"
  pair of `href="#"` links (never wired to the real `/users` route or
  anything else) and three icon-only `href="#"` nav items (bell/list/
  envelope) that looked like notification shortcuts but went nowhere -
  confirmed via the same grep pass, not assumed.
- Now-unused npm dependencies: `chart.js`, `@coreui/chartjs`,
  `@coreui/react-chartjs` (only the deleted chart/widget/dashboard demo
  files used them), `classnames` (only `Colors.jsx` and the old
  `Dashboard.jsx` used it). `prop-types` and `simplebar-react` stay -
  `AppSidebarNav.jsx` (real layout code) uses both. `src/scss/examples.scss`
  (CoreUI's own "remove in your application" comment) and its `App.jsx`
  import, the `@coreui/chartjs` `@use` line in `style.scss`, and the 9
  now-orphaned `assets/images/avatars/*.jpg` files are gone too.
- Dropping the Icons/Flags/Brands/chart.js demo chunks took the production
  build from several multi-megabyte chunks (`Flags` alone was ~3.1 MB
  minified) down to well under 1 MB total - a direct, measured win for the
  Raspberry Pi target (section 1), not just tidiness.

**What stayed, deliberately, as real (not demo) pages**:
- `views/dashboard/Dashboard.jsx` — emptied to a single placeholder card
  ("Nothing here yet"), not deleted: there's no cross-cutting "system
  overview" concept designed yet (see Devices/Orchestration for what
  actually exists), and inventing one just to fill this page would be
  scope no one asked for.
- A new `views/docs/Docs.jsx` — same empty-placeholder pattern, replacing
  the sidebar's external link to CoreUI's own doc site. This platform's
  actual documentation lives in the repo (`README.md`, this file,
  `docs/PROJECT_MASTER-1.1.md`), not behind a UI page - stays empty until
  there's a real reason to render docs in-app. (Both later became real: the
  Dashboard - its cards and folders; the Docs - the user guide from
  `docs/guide/`, 2026-10-31.)
- `views/pages/login/`, `page404/`, `page500/` — real functional pages
  (section 13), wired directly in `App.jsx` outside `routes.js`/`_nav.jsx`.
  The sidebar shortcut *links* to `/login`/`/404`/`/500` (the old "Extras >
  Pages" group) were removed as demo-only navigation - none of these are
  pages a user manually navigates to from a menu in the finished product -
  but the pages/routes themselves are untouched and still reachable exactly
  as before (redirect-on-logout for `/login`, direct URL for the error
  pages).

Final sidebar: Dashboard, Devices (Nodes/Devices/Dev Simulator/Live
Events), Orchestration (Processes), Settings (Users, admin-only), Docs.

## 17. Shared table toolkit: expandable rows + persisted page state

Two more generic, registration-style pieces alongside the pagination
toolkit (section 11), built against `views/processes/ProcessesList.jsx`
and wired into that page only so far - the next page that wants either
adopts the hook/component directly, no copy-pasting.

**Expandable rows** (`hooks/useExpandableRows.js` +
`components/table/ExpandToggleButton.jsx` / `ExpandAllToggleButton.jsx`):
the hook owns no state itself - it's pure `isExpanded`/`toggleOne`/
`allExpanded`/`toggleAll` logic over an `expandedIds` array + setter the
caller already has (from `usePersistedState` below, or a plain
`useState([])` if a page doesn't want persistence). `toggleAll`/
`allExpanded` take the relevant id list as an argument rather than binding
it once, since "which rows are visible right now" is page-specific (e.g.
only the current page of a paginated table) and changes every render.
`ExpandAllToggleButton` is the one-line header counterpart: give it
`ids`/`expandedIds`/`setExpandedIds` and it renders nothing when there's
nothing expandable, otherwise the same `ExpandToggleButton` used per-row.

**Don't add CoreUI's `hover` prop to a `<CTable>` that has expandable
rows** (AGENTS_TO_DO.md 2026-09-04) - `hover` applies its highlight
per-`<tr>`, so the row directly under the cursor and the expanded
detail row right below it (a *separate* `<tr>`, per this same toolkit's
own convention) each light up/dim independently as the mouse crosses
between them - reads as the whole expanded panel's own background
flickering. Applies to any table built with this hook, not just the one
it was first caught on.

**Tables on a phone** (`components/table/narrow.jsx`, 2026-11-17): below
Bootstrap's md (768 px) a table keeps the columns a person looks for first
(the name, the main value, the actions) and hides the rest - no sideways
scroll one has to know about. `WIDE_ONLY` on a header / data cell hides it
on a phone; `NARROW_ONLY` shows something only there (a toggle, a short
form of a value - the process under a message, the status under a name);
`WIDE_ONLY_INLINE` for an inline label (a button's text - the icon stays).
The hidden columns go into the row's expanded part as label - value lines:
`<NarrowFields fields={[{ label, value }]} />` (seen only on a phone, empty
values left out) before the expanded part's own content; a row with no
expanded part of its own gets `<ExpandToggleButton className={NARROW_ONLY}>`
and `<NarrowFieldsRow>` under it. `<SmartDateTime iso>` - "Today, 14:30" wide,
the day in digits over the time on a phone. CSS (`scss/style.scss`):
`ne-row-actions` wraps a row's icon buttons two a line on a phone
(`ne-row-actions-wide` - text buttons of 4rem), `ne-table-preview` narrows a
row's small picture to 5rem (an SVG one stretches -
`preserveAspectRatio="none"`), `<pre>` in a table wraps. A grid that is a
matrix (the aquarium's safety rules - conditions x services) becomes a card
per row on a phone instead. Every core list (Nodes, Devices, Processes /
Simulator, Users, Library, Live Events, the Logs tabs, Service -> Config ->
Dashboard) and the aquarium's Service / History tables fit 390 px.

**Persisted page state** (`hooks/usePersistedState.js` +
`utils/cookies.js`): filters, search text, page size, and which rows are
expanded are the kind of thing someone sets up while actually using a
page and expects to survive a refresh - not durable data, so the browser,
not Postgres: `localStorage` since 2026-10-29 (was a cookie - one mechanism
for every page and the Dashboard's fit, the one that lasts: no expiry,
unlike a cookie's 400 days at most, and not sent with every request; an
old cookie of the same name is moved over on its first read and deleted;
storage off - the state lasts while the page is open).
`usePersistedState(key, defaults)` treats `defaults` as a
**registration**, not just a fallback: its keys are exactly what gets
read from / written to the storage (as one JSON blob), its values are what
a first visit (or a field a stale saved state doesn't have yet) starts from. A
field removed from `defaults` later stops being read even if an old
saved state still has it - the schema decides what exists, not the storage.
Returns `[state, setState]` where `setState(partial)` shallow-merges and
re-persists the whole object, same ergonomics as the app's Redux
`dispatch({type:'set', ...})` pattern elsewhere.

`usePagination` (section 11) still owns `page`/`pageSize` itself and knows
nothing about persistence - it gained one optional `onPageSizeChange`
callback, fired whenever `setPageSize` runs, so a page can mirror the new
size into its own persisted state without the pagination hook needing to
care where (or whether) that goes. The current page number is
deliberately **not** persisted - reopening a page and landing on page 4 of
what's now a different, unfiltered list would be more confusing than
useful; page size is a stable preference, current position isn't.

`ProcessesList.jsx`'s registration:
```js
const PERSISTED_DEFAULTS = {
  groupFilter: '', typeFilter: '', search: '', pageSize: 10, expandedIds: [],
}
```

## 19. Process groups + generic manage-named-list popup + filter-row convention

**Process groups are a real entity now**, not a free-text column
(`apps/api/migrations/..._create-process-groups-table.ts`): `process_groups
(id, name unique)`, `processes.group_id` references it (`ON DELETE
RESTRICT` as a DB-level backstop). The old `processes.group_name` text
column is gone entirely - `GET /processes` joins `process_groups` for
display (`routes/processes.ts`'s `PROCESS_SELECT`). Renaming a group used
to mean find/replace across every process row sharing that string; now
it's one `UPDATE` on one row. An empty group can now exist and be listed,
which a name derived from `SELECT DISTINCT group_name FROM processes`
could never show.

`routes/processGroups.ts` (no auth gate, same as every other
devices/nodes/processes route - section 13): `GET/POST/PATCH/DELETE
/process-groups`. Every group response carries a computed `deletable`
(false if any process still references it) - the one place that check is
encoded, mirroring the `users` route's `deletable`/`deactivatable` pattern
(section 13): the UI only ever disables a button based on what the server
already decided, never re-implements the rule. `DELETE` checks and returns
a friendly `400 {"error": "group is not empty"}` before ever reaching the
FK constraint.

**`components/ManageNamedListModal.jsx`** - the generic popup asked for so
this isn't rebuilt per entity: add-one / inline-rename-one /
delete-one-if-`deletable` over a `{id, name, deletable}` list, everything
domain-specific (title, labels, the three async callbacks) passed as
props. Groups is its first and only consumer today - the next similar
"manage a small named list" popup reuses this instead of a copy-paste.

**Filter-row convention**: every list page's filter row reserves its
last, non-`xs="auto"` `CCol` (`className="d-flex justify-content-end"`) as
a right-aligned block for page-level action buttons - filters flow left
to right, actions live in that one flex-end column. This is a layout
convention (plain `CRow`/`CCol`), not a component - there's nothing to
abstract beyond "put your buttons in this column," so nothing was built
beyond documenting it here.

(Superseded specifics, section 23: the reset-filters button on the
Processes page moved from `ProcessesList.jsx`'s own single top-level
filter row into each tab's own `ProcessesTable`-owned filter row - since
the tabs rework gave every tab its own filter combination and its own
`groupFilter`/`typeFilter`/`statusFilter`/`search` state, "one reset next
to one shared filter row" no longer applied - and its icon is `cilFilterX`,
not `cilReload`. The convention above (right-aligned trailing `CCol`)
still holds, just per-tab now instead of page-level.)

One wrinkle worth remembering: `TableSearchInput` (section 11)
deliberately owns its typing state after mount and never resyncs from a
changed `value` prop, so `setPageState({search: ''})` alone doesn't clear
what's actually showing in the box. `ProcessesList.jsx` forces a remount
via a `key` bumped on every reset (`key={searchResetToken}`) instead of
touching `TableSearchInput`'s debounce logic.

## 20. Running the stack

```
make env                  # .env from .env.example with random secrets (up / up-all run it; an existing one stays)
make up                   # platform only: postgres, redis, rabbitmq, orchestrator, api, ui
make edgex-up             # EdgeX Foundry core stack only
make up-all                # both together
make logs
make down / make down-all
```

No service is expected to run outside Docker. See `Makefile` for all
available targets.

`scripts/first-env.sh` (2026-12-31): a clean checkout did not start -
`SERVICE_API_TOKEN` is empty in the example and three services refuse to run
without it. `new-project.sh` fills a new project's `.env` with it too
(`--fill`). The guide's `getting-started/first-system.md` follows this start
step by step; its frames `first-*` are taken from a new, empty installation.
`make up` / `make up-all` first ask whether another program holds a published
port (`scripts/check-ports.sh` - the ports come from `docker compose config`,
the stack's own containers do not count) and stop before the build; after the
start `scripts/wait-ready.sh [folder]` waits for the API and the interface and
prints the address (a target project's `make up-all` calls it too).
`CONTRIBUTING.md` holds the first tasks: take a done one out, keep each true.

Postgres is reachable from the host (not just from other containers) at
`127.0.0.1:${POSTGRES_HOST_PORT}` (default `55432`, e.g. `psql -h
127.0.0.1 -p 55432 -U $POSTGRES_USER -d $POSTGRES_DB`) - a separate .env
variable from `POSTGRES_PORT`, which is what containers use to reach each
other over the docker network and stays `5432` regardless. Deliberately
non-standard so it doesn't collide with a Postgres already running
natively on the host's own `5432`. Redis/RabbitMQ don't have an
equivalent - their host-side `ports:` mappings in `docker-compose.yml`
still reuse `REDIS_PORT`/`RABBITMQ_PORT` directly, unchanged.

**Battery units that differ** (2026-12-31, `energy-field/model.ts`, `devices/lib/batteryLimits.ts`): a unit's `loadShare`
weighs its part of the array's power, its `socMaxPct` bounds it under the plant's. The reserve and the plan's floor hold for
the array's mean (`dischargeAbove`), never unit by unit - else the fullest unit pulls the array under the reserve. The
Energy Ledger plans up to `arraySocMaxPct` of the units.

**The batteries' monitor and use** (2026-12-31, `energy-field/health.ts`, its README): counters per unit in `battery_health`
(core migration 120), figures null until measured, `strategy.batteryUse` weighs the units' parts; the UI -
`ui/BatteryHealth.jsx` (a year's chart, not `SeriesChart`'s day). `UnitPopup` opens on `startTab`.

**The guide's "Errors and fixes"** (`docs/guide/troubleshooting.md`, four languages, 2026-12-31): the messages a person
meets, word for word, with what to do - by place (start, sign-in, each bus, commands, the AI, a board of one's own), plus
the cases without a message from our own journal. A new or reworded message a person may see changes the row there too;
a problem that cost us time and can happen to others gets a row. No error numbers of our own - a message says it in words.

## 21. Resource Monitor (`resource-monitor` process kind)

A permanent host-health process (`apps/orchestrator/src/processes/
resourceMonitor.ts`) — CPU/RAM/disk load, seeded by `apps/api/migrations/
..._seed-resource-monitor-process.ts` into a new "System" group, no
`device_id` (it watches the orchestrator's own host, not an EdgeX device —
`device_id` was already nullable for exactly this kind of case). Same
"reuse the existing `critical` concept" approach as `temperature-monitor`
(section 10) rather than inventing a parallel one.

**Library choice**: no dependency at all, not even `systeminformation`
(the original suggestion) — Node built-ins cover everything needed:
`os.cpus()` (CPU%, via the idle/total tick delta between two consecutive
1-second samples — `os.cpus()` reports cumulative ticks since boot, not a
point-in-time load, so a single sample can't give a percentage),
`os.totalmem()`/`os.freemem()` (RAM%), and `fs.statfsSync("/")` (disk%,
stable in Node since 18.15 — same `used/(used+bavail)` formula `df` itself
uses for its Use% column). `systeminformation` bundles many unrelated
subsystems (GPU, bluetooth, USB, battery, etc.) for a project whose stated
target is Raspberry-Pi minimalism — not worth the weight for three numbers
Node already exposes directly.

**Temperature (`temp`, added 2026-08-08)**: same no-dependency stance,
extended rather than abandoned once the question came up — reads
`/sys/class/thermal/thermal_zone*/temp` directly (`readTempCelsius` in
`resourceMonitor.ts`), no `systeminformation`, no `vcgencmd` shellout. On
Raspberry Pi OS the kernel's own `bcm2835_thermal` driver exposes the SoC
temperature at `thermal_zone0` with no extra tooling; a generic x86 dev
machine can expose several zones (`acpitz`, `x86_pkg_temp`, `nvme`,
`iwlwifi`, ...) with no single well-known "the CPU" index, so the reading
reported is the **highest value across every zone found**, keeping this a
single number like the other three metrics and matching the existing
critical/warning model's own framing ("is anything on this host over
threshold"), not per-sensor alerting. Requires the container to see host
sysfs, which is Docker's default behavior, not a bind-mount this project
adds — if `/sys/class/thermal` isn't present or isn't readable at all
(most likely on a dev machine without that access), `readTempCelsius`
returns `undefined`, `ProcessMetrics.temp` is omitted from that tick's
payload entirely (not sent as `0`, which would misread as "freezing"), and
every temp-related critical/warning/message check below is skipped for
that tick only — the same "absent, not defaulted" treatment CPU's own
first-tick-after-restart case already gets. Unlike the other three
metrics, `tempMax`/`tempWarnMax` are degrees Celsius, not a percentage —
seeded defaults (migration `..._add-temp-thresholds-to-resource-monitor`)
are 70/80°C, taken from the Raspberry Pi SoC's own documented throttling
points (soft throttle ~80°C, hard throttle steps at 85°C) rather than an
arbitrary round number, since this project's actual deployment target is a
Pi.

**Container vs. host accuracy** (a real open question, not silently
assumed): CPU/RAM read from `/proc` inside the orchestrator container
reflect the real *host* values, and disk usage from the container's own
root filesystem tracks the host disk's real free space — both **only**
because `docker-compose.yml` sets no cgroup cpu/mem limit and no storage
quota on the `orchestrator` service. This holds for this project's
single-host/Raspberry-Pi deployment target; it would not hold unmodified in
a setup where the orchestrator's container itself is resource-constrained
(a host-filesystem bind-mount and cgroup-aware reads would be needed then,
not attempted here).

**Where things live** (same split as section 10): thresholds are in
`processes.config` jsonb — Postgres, design-time, writable via the same
generic `PATCH /processes/:id/config` every other kind's config already
uses (the handler merges whatever fields a request body actually contains,
rather than hardcoding `min`/`max`). Two tiers per metric: `cpuMax`/
`ramMax`/`diskMax`/`tempMax` (error — red row, the original `critical`
concept) and `cpuWarnMax`/`ramWarnMax`/`diskWarnMax`/`tempWarnMax`
(warning — yellow row, a second, less severe Redis flag added alongside
`critical`). **A threshold of 0 (or omitted) disables that specific
check** — per metric, independently, not an all-or-nothing gate on the
whole tick the way temperature-monitor's `min`/`max` are.

Live readings **are** pushed through the WebSocket feed, same as `status`/
`critical`/`warning` — though the mechanism underneath changed in section
24 (Redis-cached fleet snapshot + Pub/Sub notify to apps/messaging-gateway,
not a `nexus.events` publish per field). `metrics` is still the one field
in that snapshot refreshed *unconditionally* every tick rather than only on
an actual change (`status`/`critical`/`warning` all stay no-ops when the
value already matches - see their own doc comments). Metrics don't have
that luxury: the whole point is a live-updating reading, and an unchanged
disk% still being current every tick is *correct* here, not a bug to guard
against - though per section 24, a metrics update on its own is still only
timer-cadence, not an urgent out-of-band trigger. This wasn't the original
design - the first version had the UI poll `GET /processes/:id` once a
second instead, deliberately avoiding the bus for exactly the "flood it"
reason above. That reasoning didn't hold up: the orchestrator already
calls `setMetrics` exactly once per tick regardless, so "publish once a
second" comes for free from that existing cadence, and the polling
approach left this one feed on a completely different transport from
every other kind of live process state for no real benefit - reworked
during this session once that inconsistency was pointed out. `GET
/processes`/`GET /processes/:id` still merge the latest reading in as
`metrics: {cpu, ram, disk}` too, purely as the initial snapshot a page
load starts from before its first live event arrives (same role status/
critical/warning's REST fields already played) - `apps/ui/src/api/
client.js` no longer has a `getProcess` method, since nothing polls
anymore.

**Warning tier**: `processRegistry.getWarning`/`setWarning` and `POST
/processes/:id/warning` mirror `getCritical`/`setCritical`/`POST
/processes/:id/critical` exactly (same no-op-unless-changed, same urgent
fleet-broadcast trigger on an actual flip - section 24). The orchestrator computes both
every tick and error always wins: `warning` is only ever raised when
`critical` is false, so a metric already past its error max never leaves
the row flickering between red and yellow — it's one or the other.
Sending and consuming actual warning notifications (e.g. an email/Slack
alert) is intentionally out of scope for now — this only wires up the
threshold, the state, and the row color.

**Tick throttling**: CPU/RAM are read every 1-second tick like every other
`kind`; disk is checked at most once a minute (module-scope cache in
`resourceMonitor.ts`, keyed on nothing but time — there's one host, not one
per process) since disk usage barely moves and `statfsSync` gains nothing
from being called every second.

**UI** (`apps/ui/src/views/processes/ResourceMonitorPanel.jsx`): four
rows, not four processes — CPU/RAM/Disk/Temp, each with its live reading in
large type, a "Warning Max" `NumericStepper` and, right after it, an
"Error Max" one (step 1, same component `TemperatureProcessPanel` uses -
see section 7's `NumericStepper` entry for the hold-to-repeat mechanism
itself) for that metric's own two thresholds. `METRIC_ROWS` carries each
row's own `unit`/`stepperMax` rather than hardcoding `%`/100 everywhere,
since Temp's unit is °C and its steppers are clamped `min={0} max={150}`
instead of the `100` the three percentages use - a live reading of
`undefined` (Temp on a host with no readable thermal zone) renders as `-`,
same placeholder the panel already used for CPU's own first-tick gap. The row itself (`ProcessesList.jsx`) picks
`danger`/red over `warning`/yellow over nothing, same precedence as the
orchestrator's own critical-wins-over-warning logic — confirmed live by
dropping `cpuMax` to 1% (row turns red), then raising it back above the
current reading and lowering `cpuWarnMax` instead (row turns yellow).
Independently, **inside** the panel, each metric's own current-value text
is colored `text-danger-emphasis`/`text-warning-emphasis` (Bootstrap/CoreUI
utility classes, computed client-side from that metric's own value against
its own thresholds - not from the row-level `critical`/`warning` flags)
whenever that specific metric, not necessarily the process as a whole, is
the one past its threshold - these are deliberately the emphasis variants,
not plain `text-danger`/`text-warning`, since they're designed to stay
readable against the row's own tinted `danger`/`warning` background rather
than assuming a plain one.

**1-minute levels chart** (`ResourceLevelsChart.jsx`, sitting to the right
of the four rows): a rolling 60-second CPU/RAM/Disk/Temp line chart, one
hand-rolled inline SVG, not a charting dependency - same "Node built-ins/no
extra package" call already made for the metrics themselves. Temp's line
shares the same 0-100 y-axis as the three percentages despite being °C, not
a second scale — this project's Raspberry Pi target throttles around 80°C,
comfortably inside that range for normal operation, so the shared axis
reads fine in practice; a sample with no `temp` (thermal zone unreadable)
just draws as 0 on that one line, same as any other undefined key would. There is no
server-side history endpoint; the chart is fed purely from the panel's own
`useProcessLiveState` subscription (the same live feed that already drives
`metrics` for the three rows), buffered client-side into a `history` array
capped at `MAX_SAMPLES` (60) samples and reset to empty every time the row
is re-expanded - "the
last minute of what this browser tab has actually observed since opening
the panel," not a true historical record. The newest sample always pins to
the chart's right edge; with fewer than 60 samples the line only occupies
the right portion of the width and fills in leftward, rather than
stretching a handful of points across the full width and looking
misleadingly zoomed out. Disk's line is visibly "steppy" (flat, then a
jump) rather than smooth like CPU/RAM - an honest reflection of disk only
being checked once a minute server-side, not a chart bug.

Layout: the chart stretches to the full height of the three metric rows
and all the remaining width (parent width minus the rows' own columns) via
a flex row (`d-flex align-items-stretch`) with the rows in a plain auto-
width column and the chart in a `flex-grow-1` one. The chart's own root is
`position: absolute; inset: 0` against that `flex-grow-1` column (itself
`position: relative`), **not** `height: 100%` in normal flow - the
`flex-grow-1` column has no in-flow content of its own to give it a
height, so a plain percentage height there is circular (this chart would
be the only reason that column has any size at all) and the SVG falls back
to its own viewBox aspect ratio applied to the correctly-resolved width,
which rendered as a huge square blowing out past the whole table (caught
live, screenshotted, and fixed during this session - worth remembering for
any future "fill a flex sibling's height" component: absolute-position the
sized content instead of nesting percentage heights through it).

**Known limitation**: the first tick after an orchestrator restart has no
previous CPU sample to diff against (see above) — that one tick reports
`cpu: 0` and skips both the critical and warning checks entirely rather
than risk a false reading off a meaningless first sample.

**Hysteresis and hold (2026-10-19, migrations 075 / 076)**: a metric at a
threshold (a host's CPU temperature swinging 69-91 C within seconds under
load) raised and resolved its warning tick after tick - each re-raise a new
`log_messages` row (587 a day on the demo, the header's counters at 99+).
A raised level (`<metric>_warning` / `_error`) now holds until the value is
`hysteresis` units (config, the metric's own % or C; default 2) below the
threshold, and clears only after `holdSeconds` (default 60) below
continuously. The flags (critical / warning) and the messages use the same
rule. Per process, in the orchestrator's memory (a restart starts from the
plain thresholds). The panel: "Hysteresis", "Hold, s".

**Raise after (2026-11-07)**: a level is raised only once its metric has
been over the threshold `raiseSeconds` (config, default 30) continuously -
the demo server's CPU over 70 % for seconds (a build, the nightly jobs)
raised a warning up to 17 times an hour. The panel: "Raise after, s". Its
messages go without the platform's settling (section 22) - its own hold.

## 22. Logging + WEM (Warnings/Errors/Messages)

**The logs' size (2026-11-07)**: every service's container log capped
(`x-logging` in the compose files - `DOCKER_LOG_MAX_SIZE` 10m x
`DOCKER_LOG_MAX_FILE` 3; unbounded, the stacks' logs reached 43 GB in two
weeks on a dev machine); the api logs only the requests answered with 5xx
(`API_REQUEST_LOG=errors`; `all` - every request, ~1.5 GB a day - for
debugging); EdgeX's services at `EDGEX_LOG_LEVEL` (WARN). A number written
to EdgeX goes as a string (`edgex.ts writeValue`) - a JSON number came back
from core-command as "1.411806e+06" and an integer resource refused it.

> A one-shot report that should only be logged (never active) is an event -
> see "Process events - log only, never active (2026-10-15)" at the end.

First slice of a larger, explicitly-scoped-down logging/notifications
system - three new Postgres tables and their services, wired into real
producers, plus one new UI row. Deliberately **not** built yet (per the
user's own phased request): a Messages Configuration page (group
management, the warning/error 1-4 level→period scale), a process's own
"which message groups does this send to" editor, the `messenger` process
kind that would actually deliver WEM to devices/users/email/SMS, and any
browsing/filtering UI for the two append-only log tables below - those
are named as future work, not started.

**`device_command_logs`** (`apps/api/src/deviceCommandLog.ts`) - one row
per call to any of the Devices API's four mutating endpoints
(`routes/devices.ts`: write/auto/release/simulate), logged as an
*attempt*, not gated on success - a rejected command (forbidden state,
EdgeX 4xx) is often the more interesting thing to audit, so this runs
before those checks, not after. `source` is always `"api"` today, same
simplification `dualDevicesModel.ts` itself already makes (it doesn't
distinguish a human/UI-driven call from an orchestrator-driven one either
- there's no per-request actor identity to attach, since device routes
have no auth middleware - AGENTS.md section 13's "deliberately NOT done"
still holds, not revisited here).

**`sensor_reading_logs`** (`apps/api/src/sensorReadingLog.ts`) - one row
per readOnly (sensor) resource value, hooked inside
`dualDevicesModel.publishReading` itself rather than at the `/simulate`
route that's its only caller today - so a future real EdgeX push/poll
path (none exists yet - section 6/9 already note this) logs here too
automatically. No filtering yet, logs unconditionally ("хардкодимо,
пропускаємо все" per the request) - a real deployment's write volume on
constrained flash storage is a known, explicitly deferred concern (the
user's own framing: logs "can in the future be stored externally, e.g. on
lightweight microcomputers with write limits, or be turned off").

Both of the above are **append-only** and best-effort - modeled on
`messaging.ts`'s own `publish()` (a logging failure must never break the
real operation it's observing), each wraps its own insert in try/catch and
just warns on failure rather than propagating.

**`process_messages`** (`apps/api/src/processMessages.ts`) - WEM proper,
layered alongside a process's existing `critical`/`warning` Redis flags
(section 10/21), not a replacement. Unlike the two logs above, a row here
has a lifecycle, not just a timestamp:

- `code` is a stable machine identifier for *which* condition this is
  (`"cpu_error"`, not the human-readable text) - what dedup actually
  compares. `level` is currently just a placeholder integer (`1` for
  every entry resource-monitor produces) - there's no Messages
  Configuration page yet to give the 1-4 scale from the original request
  real meaning.
- `hidden` is a single **global** flag (confirmed with the user - not
  per-user; whoever dismisses a message, it's dismissed for everyone).
- `resolved_at IS NULL` means still active. For `type` `warning`/`error`,
  set automatically once the condition that raised it clears. For type
  `message`, **never** set automatically - a message is a one-shot
  notification ("backup completed at 03:00"), not a condition that can
  later become false the way a threshold breach can; it only leaves the
  active list via a user dismissing it (`setHidden`). This distinction
  was missed in the first pass and corrected mid-session once flagged.
- A partial unique index, `(process_id, type, code) WHERE resolved_at IS
  NULL`, enforces "at most one active row per condition" at the DB level
  too, not just in application code.

**`syncActiveMessages(processId, type, entries, source)`** - the shared
dedup/reconciliation mechanism the original request asked for ("step 4").
A process calls this with the *complete current set* of codes it
considers active for one `type`, not just newly-appearing ones (mirrors
how `resourceMonitor.ts` already recomputes cpu/ram/disk fully every
tick, not incrementally). Diffs that against the DB inside one
transaction: a new code is INSERTed; a still-active code has its
`level`/`text` refreshed in place *only if they actually changed* (a live
reading like "CPU at 90%" becoming "CPU at 95%" doesn't count as a new
occurrence); a code no longer present gets `resolved_at` set (types
`warning`/`error` only, per above). Publishes the process's complete
active list (`field: "messages"`, `ProcessEventEnvelope` -
`messaging.ts`) exactly once per call, and only if something in the diff
actually changed - same no-redundant-publish principle as
`setCritical`/`setWarning`, just computed over a set instead of a single
boolean, since a boolean only has two states to compare and this has to
diff two code sets. `setHidden` (UI-driven dismiss) publishes the same
event after toggling, so every viewer's row updates immediately.

**In the interface's language (2026-11-08, migration 106)**: a message
carries `i18n` - `{ ns, template, params }`: the producer's English template
with its `{{placeholders}}` and their values; `text` stays the English filled
in (the logs, the search, the AI, the rows from before). A producer builds
both with `wem(template, params)` - `{ code, level, ...wem("{{name}}: frost
risk", { name }) }` (`devices/lib/wem.ts`; `ctx.wem` in a plugin's context;
the built-ins - `apps/orchestrator/src/messageText.ts`); it never names its
package: the orchestrator adds `ns` from the process's kind - the plugin
file's folder (`kindPackages.ts`, `apiClient.withPackage`; a built-in kind -
`core`). The UI's `messageText(m)` (`src/i18n`) translates the template in
that package's `ui/locales` (then the core's) - the header's notifications,
Logs -> Messages, the processes' WEM rows, the aquarium's Control / Logs
tabs. A text with a nested template literal, or one made whole elsewhere
(`{{v}}` alone), is still plain English - convert it when touched.

**Settling (2026-11-07, `apps/orchestrator/src/messageSettle.ts`)**:
`apiClient.syncMessages` holds a warning / error gone from a process's
report `ORCHESTRATOR_MESSAGE_CLEAR_AFTER_MS` (30 s) more, with its last
text - back within it, it is the same message, not a new row; the
process's `setCritical` / `setWarning` hold with it (a held error wins).
Every producer has it (the plugins' ctx is the same `apiClient`); a
producer with its own hold passes `{ clearAfterMs: 0 }` (resource-monitor).
After an orchestrator restart the hold starts from what the API has active
(`GET /processes` `messages`): a process's first tick, before its state is
loaded, reported nothing - each deploy resolved every aquarium warning and
raised it again seconds later as a new row.
Why: conditions at their edge - a simulation's writes failing every other
tick while EdgeX restarts on a deploy, a tank charge around a threshold -
logged a new row each time they came back: 3 265 unread errors and 1 769
warnings on the demo in three days, the header at 99+ for everyone.

**Simulations' messages are quiet** for a person without
`simulation.view` on their unit (2026-11-07, `access/scope.ts`
`quietSimulations`): the stream scope's `quiet` ids - the gateway sends
those processes without their flags / active messages and leaves them out
of the unread counters; `GET /log-messages` and `/logs/commands`
(`scopeIds(..., { quiet: true })`) leave their rows out. `GET /processes`
still lists them (the aquarium's calibration wizard and dosing read their
simulation's state for a person without simulation.view).

**Real producer**: `resourceMonitor.ts` (section 21) now calls
`apiClient.syncMessages` twice per tick - once for `"error"`, once for
`"warning"` - one entry per metric that's currently past its respective
threshold, independent of the row-level `critical`/`warning` flags (so
CPU and RAM can each carry their own message simultaneously). This was
the minimal real wiring needed to make the UI row below actually
demonstrable end-to-end rather than dead code - confirmed live: CPU
pushed over its error threshold produced `cpu_error`, RAM over its warn
threshold produced `ram_warning` at the same time, both sorted
error-first; restoring a threshold auto-resolved and removed its message;
dismissing one while the condition was still active correctly hid only
that one row (verified via direct DB/log inspection, not just the UI, to
rule out a false read from browser-automation testing noise).
`temperatureMonitor.ts` (section 10) is the second real producer, added
once the user noticed Temperature Control never showed any WEM entries
despite raising `critical` - it wasn't wired to `syncMessages` at all
originally, only the boolean flag.

**Badges**: `apps/ui/src/utils/wem.js`'s `wemBadgeClass(type)` is the one
shared helper for how WEM-classified text gets colored, used by both
`WemRow.jsx` (the message list) and `ResourceMonitorPanel.jsx` (each
metric's own value, badged when its zone is `warning`/`error`, plain when
`normal`) - a solid/bright background (`bg-danger`/`bg-warning`/
`bg-success`, not the pale `-subtle` variant used for row highlighting
elsewhere) with `rounded-pill` corners, always paired with plain black
text rather than a matching-tinted one - the bright background is already
the signal, and `ResourceMonitorPanel`'s metric values no longer change
their *text* color by zone at all (an earlier version did, via
`text-danger-emphasis`/`text-warning-emphasis` - replaced per explicit
user direction: text is always black, the background is what changes).

**Row order**: Messages are no longer their own table row at all - they
render *inside* the detail panel's cell, after the panel's own content
(`ProcessesList.jsx`'s `ProcessRow`: plain row → [detail panel + `WemRow`]
as one cell, only when expanded). Earlier versions gave Messages their own
row, first below the panel, then above it, independent of expand/collapse
- both left the collapsed table jumping up/down as conditions came and
went, since a row could appear/disappear at any time regardless of user
action. Nesting `WemRow` inside the already-expandable panel cell means
messages only ever show once the user has deliberately opened that
process, so the collapsed table's layout is stable no matter what's
happening underneath. This also simplified the border logic: the plain
row drops its bottom border exactly when `expanded && Panel`, and the
panel row (when it renders) is unconditionally last, no more conditional
border-dropping needed on `WemRow` itself.

**Dismiss only applies to `type: "message"`** - clarified after the first
pass had every type's `.btn-close` wired up the same way. An error/warning
is tied to a live condition; it's visible for exactly as long as that
condition holds and leaves the active list on its own once resolved (via
`syncActiveMessages`), with **no** user-facing way to hide it early. Only
a one-shot `message` (no ongoing condition to clear) leaves the active
list via the user reading and dismissing it. Enforced twice, not just
once:
- **UI** (`WemRow.jsx`) only renders the `.btn-close` when
  `message.type === "message"` - error/warning lines render with no
  dismiss control at all.
- **API** (`processMessages.setHidden`) independently rejects
  `hidden: true` for any other type before touching the row, throwing
  `MessageNotDismissableError` - caught in `routes/processes.ts`'s PATCH
  handler and turned into a 400 - so a stray/non-UI call can't hide an
  active error/warning either, same defense-in-depth reasoning as
  `temperature-monitor`'s independent safety check.

**API surface** (`routes/processes.ts`): `POST /processes/:id/messages`
(orchestrator-only, body `{ type, entries }`) and `PATCH
/process-messages/:messageId` (UI-driven, body `{ hidden }` - no
`:id/messages` nesting check, a message's own id is already globally
unique; 400 if `hidden: true` targets a non-`message` entry, per above).
`GET /processes`/`GET /processes/:id` merge in `messages:
ProcessMessage[]` (active, non-hidden, pre-sorted) via
`listActiveMessages`, same "REST gives the initial snapshot, the live
feed keeps it current" role `metrics`/`critical`/`warning` already play.
`listActiveMessages`'s sort tiebreaks on `created_at` via `new Date(...)`,
not `.localeCompare` - `pg` hands back `timestamptz` columns as `Date`
objects, not strings, so the original `.localeCompare` only surfaced once
two active entries actually tied on type+level (single-message testing
never exercises that path) and then threw, 500-ing `GET /processes`
entirely.

**UI** (`apps/ui/src/views/processes/WemRow.jsx`): a plain content block
(not a table row - see "Row order" above) rendered as the last thing
inside a process's own detail panel cell, right after `<Panel />`, only
when that process is both expanded and has a panel for its kind
(`KIND_PANELS`) - a process kind with no panel currently has no way to
show messages either, but every real WEM producer today (`resource-
monitor`, `temperature-monitor`) does have one. Each message is its own
line, numbered continuously (not renumbered per type) in already-server-
sorted order, colored per its own `type` via the shared `wemBadgeClass`
helper (see "Badges" above) - not per the row as a whole, since one
process can have errors, warnings, and messages active concurrently. A
small `.btn-close`, only on `message` lines (see above), calls `PATCH
/process-messages/:id`.

**Disk-specific `message` notice** (`resourceMonitor.ts`): on top of the
regular per-metric error/warning entries every metric gets, Disk
additionally gets a `message` (`disk_warning_notice`/`disk_error_notice`)
whenever it's over its warning/error max - CPU and RAM deliberately don't
get this, it's Disk-only by request, not a fourth generic per-metric
loop. Sent via its own `syncMessages(process.id, "message", entries,
"when-hidden")` call, same tick as the existing error/warning calls.

That trailing `"when-hidden"` is `autoResolve` (`syncActiveMessages`'s
5th param, added after this notice first shipped, type
`"always" | "when-hidden" | "never"`) - **not** the default for `type:
"message"` (`"never"`), and deliberately overridden here. Went through
two bugs before landing on this three-way design; both real user reports
against the same feature:

1. First version left `autoResolve` at its `"never"` default. A dismissed
   notice then stayed hidden forever: `syncActiveMessages` had no signal
   it ever needed resolving, so a later re-trigger just re-found the same
   still-hidden row by its unchanging code and rewrote its text in place
   - reported as "closed it, then raised and lowered the limits again, no
   new message ever showed back up."
2. Fixed by adding a plain boolean `autoResolve: true`, resolving the row
   unconditionally whenever Disk dropped back under threshold - **whether
   or not the user had dismissed it yet**. That broke rule 1 the other
   way: a message the user hadn't closed would vanish on its own the
   instant Disk normalized, reported as "the green message disappears
   together with the warning condition, but it should only disappear when
   someone hides it."

The fix for both at once is conditioning resolution on `hidden`, not
applying it unconditionally: `"when-hidden"` only resolves a row on a
missing code if that row is *already* dismissed (`hidden = true`) -
that's the case that needs a fresh row to appear when the condition later
re-triggers. A row still showing (`hidden = false`) is left alone even
after its code goes missing, so it keeps satisfying "message: visible
until the user closes it" (rule 1) with no time limit tied to the
underlying reading. Once the user does dismiss it, the *next* tick where
the code is still missing (or already was) resolves it then, via the same
codepath - `resolved_at` and `hidden` are independent columns throughout,
dismissing never touches the former and resolving never touches the
latter. A later re-trigger finds no still-active row for that code (the
old one now has `resolved_at` set, outside the partial unique index's
`WHERE resolved_at IS NULL` scope) and INSERTs a fresh one - undismissed,
back in the active list.

`"always"` (the default for warning/error) resolves unconditionally,
matching their original behavior exactly - they're never dismissable in
the first place (`hidden` is always `false` for them), so `"always"` and
`"when-hidden"` would coincide for that type anyway; `"always"` is kept
explicit rather than derived, since it's the simpler/original semantics
and doesn't depend on this notice's later fixes. `"never"` remains the
default for `type: "message"` overall, correct for a true one-shot
notification that's sent once and never re-asserted (e.g. the still-
hypothetical "backup completed at 03:00") - such a producer has no
"missing from this call" signal to act on in the first place, since it
only ever calls once.

## 23. Processes page: tabs, Dashboard, and the three group entities

The single flat Processes table (section 10/21/22) became a tabbed
workspace: **Dashboard**, **All**, one dynamic tab per **Tab Group**
(admin-ordered, see below), **Controllable**, **Permanent**, **Settings**
- in that order, `apps/ui/src/views/processes/ProcessesList.jsx`'s
`tabDefs`. Built on CoreUI 5.13's newer fully-controlled tabs API
(`CTabs`/`CTabList`/`CTab`), first use of it anywhere in this app (the
only prior tab-shaped UI was the sidebar's `CNavItem`/`CNavLink`, a
different component family). Deliberately **not** `CTabContent`/
`CTabPanel` for the bodies - reading CoreUI's source shows `CTabPanel`
never unmounts an inactive panel (only toggles CSS classes), which would
keep every tab's `ProcessesTable` - and every row inside it, each
independently subscribed to the live WebSocket via `useProcessLiveState`
- mounted simultaneously across every tab a process appears in.
`ProcessesList` instead renders whichever tab's body is active via a
plain conditional (`renderActiveTab()`), so only the current tab is ever
mounted.

### Three group entities, not one

The page ended up needing three different "named group of processes"
concepts, easy to conflate (an earlier pass genuinely did, see below) but
serving unrelated purposes:

- **Process Groups** (`process_groups`, `routes/processGroups.ts`,
  unchanged since section 10/17) - the *technical* system a process
  belongs to (heating, lighting, security, aquarium...). Drives the
  existing Group column and its filter dropdown. Alphabetical only.
- **Tab Groups** (`tab_groups` + `process_tab_groups`,
  `routes/tabGroups.ts`) - an *operator's own curated workspace*:
  whichever processes one operator wants to watch, regardless of which
  Process Group they're technically in (an operator isn't necessarily
  responsible for one whole technical system - they may need to watch
  processes across several, for business-logic reasons unrelated to the
  technical grouping). Each Tab Group is one dynamic page tab, in
  admin-controlled `position` order - unlike Process Groups, order here
  is a real UX concern since it's literally tab order.
- **Message Groups** (`message_groups` + `process_message_groups`,
  `routes/messageGroups.ts`) - WEM *notification routing* (section 22's
  original "which message groups does this process send to" concept,
  finally built): which recipient eventually gets which processes'
  warnings/errors/messages. Deliberately decoupled from Process Groups
  for the same reason as Tab Groups (an operator's notification needs
  don't align with the technical grouping) - and *also* decoupled from
  Tab Groups, since "which tab shows this process" and "who gets notified
  about this process" are independent questions with independent
  answers. No `position` - nothing here drives an ordered UI. The actual
  delivery mechanism (who/what a "recipient" is, how a message physically
  reaches them) is still deferred, same as the still-unbuilt `messenger`
  process kind named in section 22 - this table is what a future
  delivery mechanism would read from, not something that does anything
  on its own yet.

Tab Groups and Message Groups are structurally near-identical (admin-
named list, many-to-many with processes via a join table, `ON DELETE
CASCADE` both directions, freely deletable any time - no "must be empty"
rule like Process Groups has) and both assigned per-process via the same
popup (see below) - the only structural difference is Tab Groups'
`position` column and its `PATCH /tab-groups/reorder` endpoint (validates
the submitted id set exactly matches what currently exists, 400s on any
mismatch, then reassigns `position = index` per entry in one
transaction) - Message Groups has no reorder endpoint at all.

**History**: the first pass built only one entity, named "Message
Groups" in code, that did both Tab Groups' job (driving ordered dynamic
tabs) and was described as the notification-routing concept - conflating
the two. Flagged by the user with a concrete example of why they diverge
(an operator watching processes across multiple Process Groups for
business reasons, who should only receive notifications relevant to
*their* work, not their whole technical system) - the fix was a rename
(the tab-driving entity became "Tab Groups", freeing up "Message Groups"
for a fresh, genuinely separate entity with the same name) rather than a
new concept bolted onto the old one.

### Filter bar

Every listing tab renders through the shared `ProcessesTable`
(`apps/ui/src/views/processes/ProcessesTable.jsx`, extracted from the
original single-tab `ProcessesList.jsx` so Dashboard/All/each Tab
Group/Controllable/Permanent share one implementation rather than
duplicating table+pagination+expand-row logic six-plus times). Which
filter controls a tab shows is **not** a single on/off switch - a
`filters` prop (`{ search?, group?, type?, status? }`) lets a tab declare
any combination, and `ProcessesList.jsx`'s `TAB_FILTERS` map is the
single place that decides the combination per tab key (any key not
listed, i.e. every dynamic `tg:*` Tab Group tab, falls back to
`TAB_FILTERS.all`) - changing a tab's filter bar later is a one-line edit
there, no other file involved. Today: All/Controllable/Permanent/every
Tab Group tab get Process Group + Type + Status + Search; Dashboard gets
Search only (its own `FILTERS` constant in `DashboardTab.jsx`); Settings
has no listing at all. Type is intentionally left interactive (not
disabled/locked) on Controllable/Permanent even though it's redundant
there with the tab's own base scope - picking the "wrong" type just
surfaces the existing empty-state message, which is simpler than
special-casing those two tabs out of an otherwise uniform component.
Status (`active`/`inactive`) filters on `p.status`, the same field the
Status column badges off - a process with no `status` at all (permanent/
system kinds, which show the plain "Running" badge instead of ON/OFF) is
always `active` here, since it has no off state to be `inactive` in; only
an explicit `status === 'off'` counts as inactive.

The filter row itself always renders, even when the current combination
matches zero processes - `filtered.length === 0` only swaps out the
table+pagination for the `emptyMessage` `CAlert` below the row, not the
row itself. An earlier version returned the alert *instead of* the whole
component body, which took the filter controls down with it the moment a
filter produced an empty result (e.g. a Tab Group tab's own "no processes
in this tab group yet" state, or any filter combination with no matches),
leaving no visible way to change or clear whatever filter just caused
that. The reset-filters `IconButton` (`cilFilterX`) lives inside this
same filter `CRow`, in a trailing right-aligned `CCol` - not next to the
`CTabList` above it - so it always sits next to the controls it actually
clears; `hasActiveFilters` (whether to show it at all) is computed
locally in `ProcessesTable` from whichever of `search`/`groupFilter`/
`typeFilter`/`statusFilter` that tab's own `filters` flags make relevant,
and `onResetFilters` is supplied per tab key by `ProcessesList.jsx`'s
`handleResetFilters(tabKey)`.

Persisted per-tab (`usePersistedState('rasbora.processesPage', ...)` -
a *new*, independent registration, not a repurposing of the older
`'rasbora.processes'` key from section 17, which is left alone/generic
for whichever future page wants its own): `perTab[tabKey] = { search,
pageSize, groupFilter, typeFilter }`. `expandedIds` is the one thing kept
global rather than per-tab - the same process/detail-panel regardless of
which tab it's viewed from. Note `usePersistedState` only merges
top-level cookie keys (its own doc comment), not nested ones - a `perTab`
entry for a tab that didn't exist yet when the cookie was last written
needs its own `?? DEFAULT_TAB_STATE` fallback at read time, which
`ProcessesList.jsx`'s `tabState()` helper provides.

### Dashboard tab

Every process that has *ever* had an active WEM entry since last
cleared - `processes.dashboard_flagged_at` (nullable `timestamptz`), set
once by `processMessages.maybeFlagForDashboard(processId)`: a single
`UPDATE ... WHERE dashboard_flagged_at IS NULL AND EXISTS (SELECT 1 FROM
process_messages WHERE process_id = $1 AND resolved_at IS NULL)`, called
unconditionally at the end of every `syncActiveMessages` (cheap, one
indexed `EXISTS`; idempotent via the `IS NULL` guard, safe to call
whether or not this particular sync actually changed anything). Stays
flagged - shown on Dashboard - until a user clicks the row's X, which
only succeeds (`DELETE /processes/:id/dashboard-flag`, 400 otherwise)
once the process is genuinely back to zero active entries
(`processMessages.hasActiveEntries`, checked server-side, not just a
client-side disabled state). Empty Dashboard renders a plain green "OK"
`CAlert`, nothing to page through.

`hasActiveWem` (in `GET /processes`' `withLiveState`, and now also in
`ProcessFleetEntry` - see section 24) is **not** derived from the same
response's `messages` array - `listActiveMessages` (used for `messages`)
excludes `hidden` entries for *display* purposes, but the Dashboard
flag/unflag rule cares about the underlying condition regardless of
whether a user has hidden its notification, so it's a separate,
unfiltered `hasActiveEntries` check.

**Bug, found live (2026-07):** this used to be REST-only (read once at
`DashboardTab.jsx` mount, never refreshed), on the theory that staleness
could only ever make the X *more* conservative and never incorrectly
enabled. That reasoning missed the actual failure mode: a process whose
active WEM genuinely resolved *while the page stayed open* kept a stale
`true` forever, permanently disabling the button at the DOM level - no
click ever reached the handler, reported live as "the button doesn't
react to clicks at all" (easy to miss, since a disabled icon button
doesn't look dramatically different from an enabled one at a glance).
Fixed by pushing `hasActiveWem` through the same live broadcast as
`dashboardFlaggedAt` (section 24's `ProcessFleetEntry`) and reading it in
`DashboardTab.jsx` the identical way: `liveEntry ? liveEntry.hasActiveWem
: process.hasActiveWem` - not `??`, same reasoning as `dashboardFlaggedAt`
above. Compounding this, clearing the flag (`DELETE
.../dashboard-flag`) previously relied on the next periodic/urgent
broadcast tick to inform the UI at all, so a successful removal could
still visibly linger on Dashboard for up to a full broadcast interval -
the route now calls `broadcastForced("dashboard-flag-cleared")` right
after the flag-clearing `UPDATE`, so the row disappears the instant the
click succeeds.

### Settings tab

Four cards (`apps/ui/src/views/processes/SettingsTab.jsx`), each backed
by the shared `apps/ui/src/components/NamedListManager.jsx` (extracted
from the old `ManageNamedListModal.jsx` popup - AGENTS.md history: that
popup's "Manage groups" button lived in the main toolbar; both are gone
now that the form lives in this tab instead, and nothing else needed the
modal wrapper, so it was deleted rather than kept unused):

- **Process Groups** - unchanged CRUD, moved from the old popup.
- **Tab Groups** - `orderable`, with up/down arrow buttons per row
  (`NamedListManager`'s own `move()`: swaps the clicked row with its
  neighbor in the *current displayed order* and resends the complete new
  id array to `PATCH /tab-groups/reorder`, matching that endpoint's
  "whole list, not a single move" contract).
- **Message Groups** - same CRUD shape, not `orderable`.
- **Message Levels** - `MessageLevelsForm.jsx`, a fixed 8-row matrix
  (`message_levels` table: `type` × `level` 1-4, seeded by migration, no
  add/remove - only `mode`/`period_deciseconds` per row are ever edited).
  `mode` is one of `off`/`constant`/`shortBeep`/`longBeep`; period
  (tenths of a second) is a plain `CFormInput type="number"`, not the
  `NumericStepper` used elsewhere for click-and-hold device values -
  `NumericStepper`'s own `format()` is hardcoded to `.toFixed(2)`, which
  would misrender an integer decisecond count as `"5.00"`, and its whole
  press-and-hold-repeat machinery is irrelevant to a rarely-touched
  settings field. Config-storage only for now - nothing reads these
  values to actually play a sound yet, same "not built yet" status as the
  Message Groups delivery mechanism above.

### Per-process Settings popup

`apps/ui/src/views/processes/ProcessSettingsModal.jsx`, opened by a new,
unconditional first action button on every row (`cilSettings`, white/
outline like every other `IconButton` default - rendered *before* the
per-kind action buttons so it's never hidden behind `process.actions`
being empty for permanent processes). Two independent `CFormCheck`
sections - Tab Groups and Message Groups - each its own fetch-on-open
(`GET /processes/:id/tab-groups` / `.../message-groups`, just the id
array) and its own locally-edited `Set`, saved together on one Save
click (`Promise.all([setProcessTabGroups, setProcessMessageGroups])`,
both `PUT`s replacing the complete membership set rather than an
incremental add/remove). The sections mount only while the modal is
actually open (`{visible && process && (...)}` inside `CModalBody`, not
just CoreUI's own `visible`-styling) - otherwise every row's hidden popup
would eagerly fetch membership for a process nobody has opened Settings
for; mounting fresh each open also means each section's own `loading`
state (initialized `true`) is correct on every reopen with no separate
reset plumbing needed. `CModal` itself stays unconditionally rendered
(only `visible` toggles) so CoreUI's own open/close transition still
works - conditionally unmounting the whole modal component would skip
that.

### Row action buttons

`ProcessRow`'s trailing cell renders every per-row control - the per-kind
action buttons (ON/OFF etc.), the Settings gear, an optional caller-
supplied `extraAction` (Dashboard's remove-X), and the expand toggle - as
one `d-flex justify-content-end align-items-center gap-1 flex-nowrap`
row, left to right in that order (i.e. right to left: expand toggle,
extra action, settings, on/off - the order a reader actually scans it
in). Previously each control was a separate, independently-wrapping
inline element split across two table cells (actions cell + a second
cell just for the expand toggle); at narrower widths they'd wrap onto
separate lines vertically instead of staying one row. Both cells were
merged into one (the header row merges the same way - "Actions" label +
`ExpandAllToggleButton` share one `text-end` header cell now, `colSpan`
on the expanded-detail-panel row dropped from 5 to 4 to match).

`components/IconButton.jsx`'s `center` prop (opt-in, added by the user)
centers a bare `CIcon`'s baseline, which otherwise sits visibly above
middle inside a button. It does this via `align-middle`
(`vertical-align: middle`) on the icon itself, **not** by making the
button a flex container (`d-flex align-items-center justify-content-
center`, the original approach) - flexing the button changes its
auto-height calculation from the font-size/line-height math every
text-labelled button and form control uses to the icon's own ~16px
content box, making icon-only buttons visibly shorter than their
text-labelled siblings in the same row. `align-middle` on the icon fixes
the same baseline offset without touching the button's box model.

## 24. Process public-state broadcast (Redis + Pub/Sub, not `nexus.events`)

An analysis of everything actually flowing over `nexus.events` (section 9)
turned up real scatter on the `process` domain: five independent
`process.<id>.<field>.changed` routing keys (status/critical/warning/
metrics/messages), each its own payload shape, `metrics` publishing
unconditionally despite the `.changed` name, and - the concrete gap - no
Redis-backed snapshot for `process.*` the way `device.*` has (`state:*`,
section 9), so a freshly-connected WebSocket client got every device's
current value immediately but nothing for processes until the next live
change. The UI worked around this with a second mechanism entirely (a
plain REST `GET /processes` for the initial value, WS only for deltas) -
itself part of the scatter this section replaces.

**The bigger call, from the user**: `nexus.events`/RabbitMQ's actual job is
device/node data and commands - potentially many independent consumers,
worth a durable topic exchange. Process public state has exactly two
consumers, ever: this same service (its own REST layer) and
apps/messaging-gateway (WS fan-out to the UI). Neither needs a message
broker's guarantees for this. So process state was pulled off
`nexus.events` entirely, not just reorganized on it - `messaging.ts` is
device-domain only again, and process state flows through Redis alone:

- **`processRegistry.ts`** owns one Redis **hash** per process,
  `process:{id}:public` (fields `status`/`critical`/`warning`/`metrics`/
  `messages`/`updatedAt`) - replacing the previous five independent keys.
  One `HGETALL` (`getPublicState`) reads a process's complete public state;
  each field write (`setStatus`/`setCritical`/`setWarning`/`setMetrics`/
  `setActiveMessages` - the last called from `processMessages.ts` after
  every WEM reconciliation, not owned there) is an `HSET`, so concurrent
  writers touching different fields of the same process's hash can never
  clobber each other the way a read-modify-write JSON blob could.
  `getStatus`/`getCritical`/etc. and their signatures are unchanged from
  before this section - `routes/processes.ts`'s `withLiveState` needed no
  changes at all.
- **`processStateEvents.ts`** - a bare `node:events` `EventEmitter`,
  nothing process-specific about it. `processRegistry.ts`/
  `processMessages.ts` `emit("urgent", ...)` on a transition that matters
  (see below); `processBroadcast.ts` listens. Exists only to avoid a
  circular import - `processBroadcast.ts` already imports
  `processRegistry.ts` to assemble the fleet snapshot, so the reverse
  import (registry -> broadcaster) would cycle; a third, dependency-free
  module both sides import instead breaks that.
- **`processBroadcast.ts`** - the assembler and the only place that decides
  *when* to refresh. `assembleSnapshot()` reads `SELECT id, type FROM
  processes` (Postgres, for the controllable-only status suppression
  `withLiveState` already applied - a permanent/system process reports no
  `status` field at all, not a fabricated `"on"`) plus one
  `getPublicState()` per id, one process's failure logged and skipped
  rather than failing the whole broadcast. `broadcastNow()` writes the
  assembled snapshot to the Redis key `process:state:latest` (JSON blob -
  this one *is* a plain cache key, not a hash, since it's written wholesale
  by one place, not field-by-field by several) and `PUBLISH`es a one-word
  notify on the `process:state:updated` Pub/Sub channel. Two triggers:
  - **Timer** - `startProcessStateBroadcastLoop()`, interval from
    `PROCESS_STATE_BROADCAST_INTERVAL_MS` (`.env`, default 5000) -
    deliberately decoupled from the orchestrator's own 1s compute tick,
    since "live enough for a dashboard" doesn't need to match "how often a
    process re-evaluates its own condition".
  - **Urgent** - `critical`/`warning` transitions and a brand-new active
    WEM entry (`processMessages.syncActiveMessages` inserting a row, not
    updating an existing one's text/level and not a resolve/dismiss) each
    `emit("urgent", ...)`; `scheduleUrgentBroadcast()` debounces/coalesces
    a burst of these into one broadcast (250ms - long enough to cover one
    process's full sequence of sequential HTTP calls from a single
    orchestrator tick, so the coalesced broadcast reads settled state, not
    a write half-applied). `status`/`metrics` changes are deliberately
    **not** urgent (confirmed with the user) - a status flip is already
    reflected in the REST response the UI action that caused it is driven
    from, and a metrics reading a few seconds stale on the bus isn't
    "urgent" the way a fresh critical/warning transition is.
  - **Forced** - `POST /processes/state/broadcast` (`{reason?: string}`,
    fleet-wide, not scoped to one process id - the broadcast itself is
    always the whole fleet) bypasses the debounce and fires immediately.
    Exposed on the orchestrator's `apiClient.ts` as `forceStateBroadcast()`
    per the user's explicit ask ("передбачити можливість пушнути весь стан
    процесів насильно командою з процесу") - not called by any process
    kind today, the capability exists for a future one that needs it.
- **`apps/messaging-gateway`** never touches Postgres and never assembles
  anything - it only relays what `processBroadcast.ts` already put
  together. A **second, dedicated** ioredis connection
  (`subscriberRedis = redis.duplicate()` in `redis.ts` - a connection in
  Pub/Sub subscribe mode can't run regular commands, ioredis's own
  constraint) subscribes to `process:state:updated`; on every message it
  re-reads `process:state:latest` and calls the same `broadcast()` fan-out
  device events already use, under a synthetic routing key
  `process.state.snapshot` (never an actual AMQP key - this data never
  touches RabbitMQ - but reusing the `{routingKey, event}` shape live
  device events carry means a WS client handles both with one code path,
  and a client's own `topics=` pattern can filter this out exactly like it
  would filter out `device.*`). The initial WS-connect snapshot
  (`readStateSnapshot()` for devices, section 9) now also calls
  `readProcessStateSnapshot()` and merges in one more `events` entry if the
  cache key exists - closing the original gap this section started from.

**Public state shape** (`processRegistry.ts`'s `ProcessPublicState`/
`ProcessPublicMessage`, restrained per the user's own framing - "стримано,
без перевантажень, саме необхідне"): `status` (omitted for non-
controllable), `critical`, `warning`, `metrics` (present only for kinds
that report it), and `messages` - the **complete** active/undismissed WEM
list, not a count/severity summary (confirmed with the user) - deliberately
the same shape `GET /processes` already returns, so this is exactly the
"necessary public data" the UI's WEM row renders, not a partial view that
would just push a REST round trip back onto whichever consumer needs the
full list.

**UI adaptation** (`apps/ui/src/api/useLiveProcess.js`): `useProcessLiveState`
rewritten for the new shape - a single incoming `event.domain === 'process'
&& event.eventType === 'snapshot'` message now carries the *whole fleet*
(`event.processes`, one entry per process), so one event replaces every
process's cached entry in `byProcess` in one pass, rather than patching one
field on one process at a time the way the retired per-field scheme did.
Every consumer (`ProcessesTable.jsx`'s `ProcessRow`, `ResourceMonitorPanel.
jsx`) kept working unchanged - the hook's own return shape per process id
(`{status, critical, warning, metrics, messages}`) didn't change, only what
feeds it internally. One real, deliberate cadence regression worth knowing
about: `ResourceMonitorPanel`'s live chart used to sample every second (the
orchestrator's own tick); it now samples at the broadcast's timer cadence
(`PROCESS_STATE_BROADCAST_INTERVAL_MS`, default 5s) unless a critical/
warning/new-message change on some process happens to piggyback an urgent
broadcast sooner - a metrics-only change is not itself an urgent trigger
(confirmed with the user). Verified live: fleet-wide critical/WEM changes
(a real out-of-range Temperature reading) reflected in the row's color and
WEM text with no page reload, `ResourceMonitorPanel`'s chart accumulating
samples, console clean throughout.

**Dashboard tab bug found and fixed after this went live**: `DashboardTab.
jsx`'s eligibility filter (`processes.filter((p) => p.dashboard_flagged_at)`)
read `dashboard_flagged_at` only from the one-time REST load `ProcessesList.
jsx`'s `reload()` produces at mount - never refreshed after that. A process
getting (re-)flagged while the page stayed open (`processMessages.
maybeFlagForDashboard`, unconditional at the end of every `syncActiveMessages`
- section 22) never appeared on Dashboard until something happened to trigger
a full REST reload at the right moment. Reproduced live by the user: clear a
process off the Dashboard, reload the page (REST snapshot correctly shows
"not flagged" at that instant), then the condition recurs server-side and
re-flags it in Postgres - but the already-loaded page never notices. Fixed
by adding `dashboardFlaggedAt` to `ProcessFleetEntry` (`processBroadcast.ts`
- one extra Postgres column on the query `assembleSnapshot()` already runs,
no new round trip) and reading it live in `DashboardTab.jsx` via a new
`useProcessesLiveState()` hook (`apps/ui/src/api/useLiveProcess.js` -
`useProcessLiveState(id)` is now a thin per-id wrapper over it) that returns
every process's live entry at once, not just one row's. The merge is
deliberately `liveEntry ? liveEntry.dashboardFlaggedAt : p.dashboard_
flagged_at`, not `live.dashboardFlaggedAt ?? p.dashboard_flagged_at` - the
field is a nullable timestamp, and `??` would incorrectly fall through to
the stale REST value whenever the live value is legitimately `null` (not
flagged), since `null` is nullish too; checking `liveEntry` itself (present
once any snapshot has been seen for that process, absent only in the brief
window before the first one arrives) avoids that. No new urgent-broadcast
trigger needed - the existing "new active message" trigger (section 24)
already fires at the exact moment `maybeFlagForDashboard` sets the flag, so
the very same broadcast that makes a WEM entry appear live also carries the
now-current flag. `hasActiveWem` (gates the remove-X's disabled state) was
deliberately left REST-only - live-tracking it would mean one extra Postgres
query per process per broadcast (`processMessages.hasActiveEntries`, not
backed by the Redis hash `processBroadcast.ts` otherwise reads for free),
and the failure mode of it going briefly stale is self-correcting (a 400 from
the server, not a silent inconsistency) - not worth that added DB load for
what wasn't the reported problem.

**Reversed (2026-07)**: that "self-correcting" call was wrong about the
actual failure mode. Staleness doesn't just delay the X becoming enabled -
if the underlying condition resolves while the page stays open, the REST
snapshot is never re-read at all, so the disabled state never clears,
ever (reported live as "the button doesn't react to clicks at all," easy
to miss since a disabled icon button looks nearly identical to an enabled
one). Fixed by giving `hasActiveWem` the exact same live treatment as
`dashboardFlaggedAt` above - added to `ProcessFleetEntry`, computed in
`assembleSnapshot()` via `Promise.all([processRegistry.getPublicState(id),
processMessages.hasActiveEntries(id)])` (parallel, not sequential; the one
extra Postgres query per process this reintroduces was accepted as the
cost of a correct disabled state), and read in `DashboardTab.jsx` with the
identical `liveEntry ? liveEntry.hasActiveWem : process.hasActiveWem`
pattern. Separately, clearing the flag (`DELETE .../dashboard-flag`) used
to leave the UI to notice via the next periodic/urgent tick, so a
successful removal could still visibly linger for up to a full broadcast
interval - the route now ends with `await broadcastForced("dashboard-flag-
cleared")` right after the flag-clearing `UPDATE`, so the row disappears
the instant the click succeeds, not on the next tick. Verified live: an
out-of-range Temperature Safety Monitor entry showed its remove-X
correctly disabled; resolving the condition (no reload) flipped it to
enabled within one broadcast interval; clicking it removed the row
immediately, console clean throughout.

## 25. Notification center (header WEM icons + popup)

Global, cross-process view of WEM (Warnings/Errors/Messages, section 22) -
distinct from a process's own WemRow (which only ever shows that one
process's *currently active* entries). Three header icons (`apps/ui/src/
components/header/NotificationCenter.jsx`, wired into `AppHeader.jsx`),
each opening the same `NotificationCenterModal.jsx` preset to its type.

**Read/unread model**: reuses `process_messages.hidden` as the read marker
for *every* type, not just `message` - dismissing an entry in this popup
is the same act as dismissing it anywhere else, global (not per-user),
same reasoning `hidden` already had (section 22). `setHidden`'s old type
restriction (only `message` could be dismissed) is gone from
`processMessages.ts` - `apps/ui`'s WemRow.jsx still only ever *renders*
its own dismiss button for `message` (that surface's intent, "stop
showing this on my process card", is unchanged), but the backend no
longer enforces it structurally, since this popup needs to dismiss
warning/error rows too and there is now only one dismiss action in the
system. Two new columns record who/when (`hidden_by` FK users ON DELETE
SET NULL, `hidden_at` - migration `1690000000022`) - `PATCH /process-
messages/:messageId` is the one route in this whole surface that requires
auth (`requireAuth`, section 13), specifically so `request.user.sub` is
trustworthy instead of a spoofable client-supplied id; this never
actually blocks a real user since AuthGate already covers the whole UI.

**Consequence worth knowing**: marking an *active* warning/error as read
via this popup also removes it from `listActiveMessages`, which is what
the process's own WemRow and the fleet broadcast's `messages` field both
read from (section 24) - so acknowledging a still-active warning here
makes it disappear from the process's own detail panel too, even though
the row may still be highlighted red/yellow (that highlight is the
independent `critical`/`warning` boolean, not derived from `messages`).
Deliberate, per explicit direction, not an oversight.

**Unread counters**: Redis-backed (`wem:unread:{message,warning,error}`,
`processMessages.ts`), not a live `COUNT(*)` per header render. Recomputed
from Postgres once at boot (`initUnreadCounts()`, `index.ts`, ahead of the
first broadcast tick - Redis is ephemeral, Postgres is the source of
truth); incremented by 1 per genuinely new row `syncActiveMessages`
inserts (not a text/level update, not a resolve); decremented/incremented
by `setHidden` on an actual hidden-flag flip. Folded into the *same*
fleet-wide broadcast envelope as process state (`ProcessFleetSnapshot.
unreadCounts`, `processBroadcast.ts`) rather than a second parallel
channel - per the user's own explicit direction ("Додай лічильники до
Redis... Додавай ці дані до потоку WebSocket"). `apps/messaging-gateway`
relays whatever's in the cached snapshot verbatim - its `toProcessStateEntry`
helper has to be kept in sync by hand with every field `processBroadcast.ts`
adds to the envelope (found live: forgot `unreadCounts` there on the first
pass, header badges silently stayed at zero even though Postgres/Redis had
the right numbers and the WS payload reached the browser - the gateway was
just dropping the field on the floor while reconstructing the envelope
field-by-field instead of spreading the cached object).

**Two independent live signals per header icon**, both riding that same
broadcast, not one styled two ways: color (neutral vs tinted) is driven by
`useUnreadCounts()` (`useLiveProcess.js`), `> 0` unread; the `.wem-blink`
animation (`style.scss`, warning/error only, deliberately fast/dramatic
per "дико блимають") is driven by whether *any* process currently has
`critical`/`warning` true (`useProcessesLiveState()`), regardless of
unread count - an already-read but still-active condition still blinks,
an unread-but-resolved one does not.

**Server-side pagination** (`GET /process-messages?type=&scope=&
processId=&search=&page=&pageSize=`, `processMessages.listProcessMessages`)
- the first list in this app that isn't client-side (section 11's "tens
of rows" doesn't hold for an append-only log that only grows; this
session's own test data alone reached 2800+ warning rows). Historical
only - `scope` is `"new" | "all"`, no `"active"` (see below, that tab
doesn't call this route at all). `type` accepts `"all"` too (no `pm.type`
condition at all) alongside the three real `MessageType`s. `processId`/
`search` (`ILIKE` on `text`) are additional optional filters, built as a
dynamic parameterized `WHERE` (conditions/values arrays, not string
interpolation) since which filters are present varies per request.
`NotificationCenterModal.jsx` reuses `TablePagination.jsx` as-is (a purely
controlled/presentational component, already agnostic to client- vs
server-driven paging) rather than building a new pagination widget - only
the state feeding it (fetched `total`/`page`, not a sliced in-memory
array) is new. Every filter setter (type/tab/process/search/page size)
resets `page` to 1 in the same event handler that changes the filter, not
a separate effect watching for the change - avoids the `react-hooks/
set-state-in-effect` anti-pattern for what is genuinely a direct
consequence of the user's own click, not derived state to reconcile
after the fact.

**Date display** (`apps/ui/src/utils/format.js`'s `formatSmartDateTime`) -
Today/Yesterday/date + time-to-the-minute, new alongside the existing
`formatDateTime` (full locale string, too wide for a dense feed) and
`formatRelativeTime` ("N minutes ago", right for one last-updated field,
reads badly repeated down a whole column where every row needs its own
reference point). `{ numeric: true }` (2026-11-11) - the date in the locale's
digits (20.10.2026) for a narrow screen's list; `smartDateTimeParts` - the same
as `[day, time]`, for a cell that puts the time under the day.

### Cosmetic revision pass (after first ship)

A round of fixes to the shipped feature above, from watching it live:

- **Fixed modal height.** `NotificationCenterModal.jsx`'s `CModalBody` is
  a flex column with an explicit `height: '70vh'` and an inner `flex-
  grow-1 overflow-auto` region around the table/empty-state/spinner -
  previously the modal's own height tracked whatever the current tab
  happened to return, visibly jumping on every tab switch.
- **"All" in the type selector.** A fourth option (`cilBell`, secondary)
  alongside the three real types, kept in `NotificationCenterModal.jsx`'s
  own `TYPE_OPTIONS`, not in `WEM_TYPE_META` - "All" has no unread count
  or blink state of its own, so it doesn't belong in the map the header
  icons iterate.
- **Active tab moved off REST, onto live process state.** Every process's
  own `messages` array in the fleet broadcast (section 24) is already
  exactly "currently active, unhidden" for that process - the Active tab
  now flattens `useProcessesLiveState()` across every process
  (`message`-type entries excluded, no active concept for those),
  filters/sorts client-side, and needs no pagination (inherently a small,
  transient set). Process *names* aren't in the live payload (only
  `process_id` implicitly, via which key in the map an entry came from) -
  `NotificationCenterModal.jsx` fetches `GET /processes` once on mount
  (cheap, a few dozen rows) to build an id->name lookup, reused for both
  this and the process filter dropdown below. Every Active-tab row is
  inherently unread (an entry with `hidden: true` is excluded from
  `listActiveMessages`/the live `messages` array by construction, section
  22) - dismissing it needs no explicit refetch either, the broadcast
  that follows the dismiss already drops it from the live list on its
  own.
- **Process + search filter row**, between the tab strip and the list,
  applying to all three tabs alike (client-side for Active, query params
  for New/All).
- **Columns reordered to Time/Process/Message/Status** (was Process/
  Message/When/Status), and the message `text` cell is colored
  (`text-{success,warning,danger}` off `WEM_TYPE_META`) in every tab now,
  not just when "All" is selected - needed once mixed-type rows became
  possible at all (previously every visible row already shared the
  header icon's own type, so per-row color would have been redundant).
  Status column simplified: no more "New" badge (unread = bare dismiss
  `X`, nothing else) and no more the read entry's name spelled out next
  to its avatar (still available on hover via the avatar's `title`).
- **Header icon blink bug + visual contrast**, both reported live:
  1. Warning and error icons were blinking *together* off one shared
     `critical || warning` boolean - a process is never both at once
     (critical always wins, section 21), so this made the warning icon
     blink for an error-only condition and vice versa. Split into two
     independent flags (`hasActiveWarning`/`hasActiveError`,
     `NotificationCenter.jsx`), each driving only its own icon.
  2. The original blink (`.wem-blink`, plain opacity fade on the icon's
     own outline) was too subtle to notice at a glance. Replaced with
     `.wem-blink-ring` (`style.scss`) - a solid `bg-{color}` disc behind
     the icon that pulses opacity, paired with a white icon on top while
     blinking - reads as "inverse" (colored fill, light silhouette)
     without needing filled/inverse icon variants CoreUI's `cil` set
     doesn't have.
- **Circular-import bug, found live.** `NotificationCenter.jsx` renders
  `NotificationCenterModal`, which reused `WEM_TYPE_META` from
  `NotificationCenter.jsx` - a real cycle that only "worked" as long as
  both sides only touched the constant inside render (JSX/callbacks), not
  at module-evaluation time. Adding `TYPE_OPTIONS` (`Object.entries(
  WEM_TYPE_META)`) at `NotificationCenterModal.jsx`'s own module top level
  exposed it - `WEM_TYPE_META` could still be `undefined` at that point
  depending on which side of the cycle the bundler evaluated first,
  throwing `Cannot convert undefined or null to object` and blanking the
  whole page. Fixed by extracting the shared constant into its own
  dependency-free module, `wemTypeMeta.js`, that both sides import
  independently - not a workaround, the actual fix, since the cycle
  itself (not just its current trigger) is what was fragile.

### Second cosmetic pass

- **Even taller modal** - `88vh` now (was `70vh`), per direct request once
  the first fixed-height fix landed. Same mechanism, just a bigger number.
- **Bulk "mark as read"** - a checkbox per unread row (none on already-
  read rows - nothing for the action to do to them) plus one header
  checkbox that selects/deselects every currently-unread row *in `rows`*
  (the current page for New/All, the whole live list for Active - not
  "every matching row across all pages", which would need a very
  different, server-side bulk primitive). Selection is ids only, in its
  own `selectedIds` state, cleared by every navigation-changing handler
  (type/tab/process/search/page-size/page) - a selection made against one
  filtered result set silently carrying over onto a completely different
  one the user hasn't looked at would be surprising. The "Mark as read
  (N)" button (`CButton`, appears only once something's selected) fires
  `Promise.all` over `api.hideMessage` for every selected id - no new bulk
  endpoint, N individual `PATCH`s is fine at this scale (a page's worth of
  rows, not thousands).

## 26. Shared visual atoms (indicators, Switch, ResetFiltersButton)

A small, explicitly named "elementary visual components" layer, requested
alongside a specific Temperature Control cosmetic pass - things that used
to be redrawn ad hoc per call site now live once, each with a single
visual job.

**`apps/ui/src/components/indicators/`** (`constants.js`'s `INDICATOR_SIZE
= 48`, matching the size the very first ad hoc version - TemperatureProcessPanel's
old inline `Indicator` - already had):
- **`StatusIndicator.jsx`** - a bold black circular bezel (`border`, not a
  second nested element) around a fill that reads the boolean state:
  light gray inactive, `color` (a prop, no fixed palette) active. Replaces
  the local `Indicator` that used to live inline in TemperatureProcessPanel.
  jsx (now `LabeledIndicator`, a thin label wrapper around this - the
  label itself isn't this component's concern, purely elementary).
  Cooler/Heater keep their existing colors (blue/red) - only the visual
  *treatment* changed, not what each one represents.
- **`BuzzerIndicator.jsx`** - a different physical metaphor, not just a
  StatusIndicator recolored: the *whole body* is black idle / red active
  (not an inner fill against a fixed bezel), with a small fixed light-gray
  "grille" dot in the center that never changes color, purely decorative
  - reads as a microcontroller-board piezo buzzer, not an LED. Built
  ahead of any call site that uses it - not wired into any process view
  yet, a deliberately unused primitive waiting on the component that will
  need it.

**`apps/ui/src/components/Switch.jsx`** - a large left-right toggle, not
CoreUI's `CFormSwitch` (Bootstrap's own switch styling is thin/small and
not straightforward to recolor per instance - this needs to be both
bigger and take its own colors). `activeColor`/`inactiveColor` are props
(default green/light-gray), not a fixed palette - this component makes no
assumption about what "on" should look like beyond its own default.
Wired into `ProcessesTable.jsx`'s `ProcessRow` for exactly the ON/OFF
action pair (`isOnOffActions()`, order-independent check on `process.
actions`) - the original per-action `CButton` rendering is still there,
completely intact, as the `else` branch for any other action set (the
still-unimplemented START/PAUSE/STOP, section 10) - explicitly kept, not
deleted, since ON/OFF happening to be the only action set that exists
today doesn't mean it always will be.

**`apps/ui/src/components/ResetFiltersButton.jsx`** - the reset-filters
control every filter row in this app now shares (previously duplicated
inline, `ProcessesTable.jsx` and now `NotificationCenterModal.jsx`'s new
process/search filter row too). Fixes a real bug in the original inline
version: it passed `variant={undefined}` to `IconButton` trying to get a
solid look, but `IconButton`'s own `variant = 'outline'` default parameter
kicks in for an explicitly-`undefined` value exactly the same as an
omitted prop - so the button was actually rendering `variant="outline"`
the whole time (white/yellow-bordered, solid yellow only on `:hover`,
matching the reported symptom precisely). `ResetFiltersButton` is its own
small component built directly on `CButton` instead, `variant` simply
never passed at all (CoreUI's own default there is solid) - solid warning-
yellow always, not just on hover. Height-matched to sibling `size="sm"`
`CFormSelect`/search inputs the same way `IconButton`'s own `center` prop
already does it (`align-middle` on the icon, not a flex-centered button -
flexing shrinks the button's auto-height below the line-height-driven
size every other `size="sm"` control in the row uses, section 23's
original finding). `active` prop controls its own visibility (`null` when
false) - one prop covers both "should this render" and "onClick", not two
things every caller has to gate separately.

## 27. Active Zummer (first sound-output process/device)

The platform's first physical-alarm device and the first real consumer of
Message Levels (section 22/23's `message_levels` table, which sat as
config-storage only until now). A single active buzzer - built-in tone
generator, driven purely 0/1 - modeled as a real device type under
`devices/standalone/speaker/active-buzzer/` (same layout as `light-regulator`,
section 7): `contract.schema.ts`, `edgex-device-profile.yaml` (mirrored
into `apps/device-service/res/profiles/Rasbora-ActiveBuzzer.yaml` +
`res/devices/active-buzzer-devices.yaml`, seeded into Postgres by
`apps/api/migrations/..._seed-active-buzzer-device.ts` - device `active-
buzzer-01`, single non-`readOnly` `Buzzer` resource, ordinary AUTO/MANUAL
actuator like Cooler/Heater, not a sensor). No `runtime/`/`firmware/` yet -
same reasoning as light-regulator, nothing for either to add over the
generic Virtual Node Runtime, and no hardware exists yet. **Real mapping,
not built yet**: CAN -> STM32 -> a single digital output port (Port0/1) -
the user's own stated plan, to be implemented once the ordered hardware
arrives.

**Process**: `active-buzzer` kind, "Active Zummer", controllable (`ON`/
`OFF` - an operator can globally silence/enable the feature, same Switch
UI as Temperature Control), seeded by `apps/api/migrations/..._seed-
active-buzzer-process.ts` into the existing `System` process group,
`device_id` -> `active-buzzer-01`. No process-level config (unlike
Temperature Control's min/max) - the entire beep policy lives in
`message_levels`, shared across every future sound-output process, not
duplicated per-process.

### Alarm policy (`apps/orchestrator/src/alarmPolicy.ts`)

A new shared module, deliberately not buried inside the buzzer's own
process file - the user's own stated plan is more than one sound-output
device eventually (some controllable, some not), each needing the same
priority/lookup logic without re-deriving it. `determineAlarmPlan(
activeLevelsByType, messageLevels)`:

- **Priority**: `ALARM_TYPE_PRIORITY = ["error", "warning"]` - error always
  wins today (confirmed with the user, who explicitly said priority
  handling will grow later - more types, and real per-producer severity
  levels beyond the placeholder `1` every kind sends today). An ordered
  array, not a hardcoded if/else, so extending this later is a one-line
  change here, not a rewrite of every caller.
- Within the winning type, the *highest* active level wins; that exact
  `(type, level)` row's `mode`/`period_deciseconds` (Settings -> Message
  Levels, already-existing UI, no changes needed there) is the plan. A
  configured `"off"` at the winning type/level stops there - it does
  **not** fall through to a lower-priority type, since the higher-priority
  condition is still genuinely active; the admin simply chose silence for
  it. This "off doesn't fall through" behavior is a deliberate design
  choice (not explicitly specified by the user), reasoned from how a real
  hierarchical alarm panel behaves - revisit if that turns out wrong.
- Only level 1 is real today for both types (matches the user's own
  request scope - "error 1", "warning 1"; levels 2-4 deferred, same as
  every other level already was).

**Safety-critical data source**: `activeLevelsByType` is deliberately
**not** derived from any process's `messages` array (`GET /processes`'
`withLiveState`) - that field excludes entries a user has hidden
(dismissed) in the notification center (section 22/25), and a dismissed
notification must never silence a still-active physical alarm (dismissing
means "I've seen it", not "the condition cleared"). Instead,
`activeBuzzer.ts` derives a synthetic `[1]`/`[]` per type straight from
the existing unfiltered `critical`/`warning` booleans (`process.critical`/
`process.warning`, now also declared on `apiClient.ts`'s `ProcessRecord` -
previously undeclared there even though `GET /processes` always returned
them, since no orchestrator process had ever needed to *read* another
process's flags before this one).

### Private tick (`apps/orchestrator/src/processes/activeBuzzer.ts`)

The shared 1s `RUNNERS` tick (`index.ts`) is too coarse to pulse a buzzer
sub-second, so `runActiveBuzzer` only *decides*, once a second, whether a
private per-process timer should be running and with what period - the
timer itself does the actual fast toggling, independent of the main loop:

- `constant` mode needs no timer - `Buzzer` is just held `true` directly
  for as long as the condition (and the process) stays on, exactly as the
  original request specified ("постійний сигнал обробляється без тіку").
- `shortBeep`/`longBeep` start a `setInterval` at the admin's own
  `period_deciseconds` (the repeat cadence, already user-editable); each
  firing sets `Buzzer` true then a `setTimeout` turns it back off after a
  fixed **on-duration constant** - `SHORT_BEEP_ON_DECISECONDS = 2` (200ms
  chirp) / `LONG_BEEP_ON_DECISECONDS = 8` (800ms tone), invented defaults
  since no real hardware/spec existed yet to derive them from (per the
  user's own instruction: the per-level `mode` choice is *which* of these
  two fixed patterns plays, not a per-level tunable duration). Clamped to
  never exceed the period itself, so a misconfigured short period doesn't
  produce a negative off-window.
- Timers are keyed by `process.id` (a `Map`), not a single module-level
  handle - nothing stops a second buzzer-kind process existing later.
  Restarts only when `mode`/`periodDeciseconds` actually changed (not
  every tick) - same "no-op when nothing changed" discipline as
  `setCritical`/`setWarning`.
- `ON`->`OFF` edge handling mirrors `temperatureControl.ts` exactly: forces
  `Buzzer` false (and stops any running timer) once, on the transition,
  not unconditionally every tick while off.
- Reaction latency to a condition resolving is up to 1s (the shared tick's
  own cadence) before the private timer stops - acceptable and consistent
  with every other kind's `critical`/`warning` transition latency; only
  the beep *pattern itself* needed sub-second precision, not the
  react-to-resolution edge.

`apiClient.ts` gained `getMessageLevels()` (`GET /message-levels`, read
fresh every tick - an admin edit in Settings should take effect on the
very next tick, not require a restart) and a `MessageLevelRecord` type
mirroring the table's own snake_case `period_deciseconds` (no camelCase
transform happens server-side for reads, only the PATCH body accepts
camelCase).

### UI

`apps/ui/src/views/processes/ActiveBuzzerPanel.jsx` (new `KIND_PANELS`
entry) - no config to edit (unlike Temperature Control), just a live
visualization via the shared `BuzzerIndicator` atom (section 26 - built
ahead of time, unwired, specifically for this) fed by
`useDeviceLiveState(process.device_id)`, same live-preferred-over-REST
pattern as `TemperatureProcessPanel`. `devices/standalone/speaker/active-buzzer/
ui/control/ActiveBuzzerControl.jsx` (registered in `DeviceDetail.jsx`'s
`DEVICE_TYPE_CONTROLS`, matching light-regulator's convention) is a
separate, self-contained lamp - device-type components can't import
`BuzzerIndicator` directly (cross-package `@coreui/react`/app-component
boundary, section 7), so it's visually identical but independently
implemented. No custom `ui/simulator` - a plain `Bool` actuator is already
well served by the Dev Simulator's generic instant checkbox, unlike
light-regulator's ranged `Level`.

Verified live: `error` level 1 set to `constant` sounded the buzzer solid
the instant a real error (Temperature Safety Monitor) went active, and
silenced it the instant the condition cleared - no page reload, in both
the Processes panel and the Devices detail page. `warning` level 1 set to
`longBeep` at a fast test period showed genuine on/off pulsing (sampled
device state across ~2s). Turning the process `OFF` mid-error correctly
forced and held the buzzer silent despite the fleet-wide error staying
active, then resumed reacting to it immediately on `ON`. Console clean
throughout; test thresholds/periods reset to their prior values afterward.

## 28. Heartbeating Control

The platform's own watchdog - detects a process whose orchestrator runner
has stopped ticking (not just a domain-level failure like Active Zummer's
alarm conditions, but the process itself going silent) and escalates
through the same WEM/`message_levels` pipeline every other alarm already
uses. Built after an explicit discussion with the user distinguishing
"not yet built" (this, and its planned siblings - command-path auth,
Redis/EdgeX reconciliation) from "wrong at the root" (nothing found -
see AGENTS_TO_DO.md's refactoring notes) - heartbeating was already on the
user's own roadmap, pulled forward as a real design/build pass.

### Config vs runtime split

Each entity (`processes`, `devices`, `nodes` - all three tables) has its
own `heartbeat_control` jsonb column:
```ts
{ stoppable: boolean,
  warning: { numberSkippedTicks: number, level: number } | null,
  error:   { numberSkippedTicks: number, level: number } | null }
```
Deliberately **not** a separate cross-entity table - confirmed directly
with the user ("вони належать їм і будуть розширювати для іншого
функціоналу"): this column belongs to each entity and is expected to grow
with more heartbeat-related fields later, same loose-jsonb convention
already used for `processes.config`/`devices.capabilities`. `stoppable`
is system-set at seed time only - never accepted by the PATCH endpoint
below, regardless of what a client sends. `level` refers to the existing
`message_levels` warning/error rows (1-4, section 22) - a stale entity is
just another WEM producer into the pipeline Active Zummer already
consumes, no new alerting mechanism.

Live/runtime state is Redis, not Postgres (confirmed with the user:
"поточний параметр в пам'яті") - `apps/api/src/heartbeatControl.ts`:
- `heartbeat:{type}:{id}:lastSeen` - a plain last-write-wins timestamp,
  **not** a TTL-expiring key. An earlier draft of this design (chat
  discussion before the user's own detailed written spec) proposed
  passive TTL-expiry detection ("free" staleness via Redis expiration,
  no watchdog needed) - dropped once the actual spec defined thresholds
  in *number of skipped ticks*: a single fixed TTL can't represent both a
  short warning window and a much longer error window for the same key at
  once, so detection has to actively compare "now minus last-seen" against
  each entity's own configured thresholds instead (see below).
- `heartbeat:{type}:{id}:stopped` - whether monitoring is currently
  paused. Only ever settable `true` for a `stoppable` entity - enforced
  server-side (`NotStoppableError` -> 400), not just a disabled UI switch.

### API (`apps/api/src/routes/heartbeatControls.ts`)

One mixed list and one update path spanning all three entity types,
per the user's own explicit direction ("Екшин збереження приймає
параметри type і зберігає зміни у відповідну таблицю однаково незалежно
від ентіті"):
- `GET /heartbeat-controls` - every process+device+node merged into one
  array (`{type, id, name, heartbeatControl, stopped, lastSeenAt}`),
  sorted by name.
- `PATCH /heartbeat-controls/:type/:id` - body `{warning, error}` only
  (never `stoppable`).
- `PUT /heartbeat-controls/:type/:id/stopped` - body `{stopped}`, the
  runtime pause/resume above.

`GET /processes` also carries `heartbeat_control` (config) plus
`heartbeatStopped`/`heartbeatLastSeenAt` (live) directly on each process
row - `apps/orchestrator`'s watchdog runner gets everything it needs from
the one `GET /processes` call it already makes every tick, no second
endpoint required. `POST /processes/heartbeat` (body `{processIds}`) is
the batched touch - see below for why batched.

### Scope: processes now, devices/nodes structure-only

Confirmed with the user: real staleness *detection* is wired up for
processes only in this first pass - they already have a natural 1s tick
driver (the orchestrator's own loop); devices/nodes have no heartbeat
producer of any kind yet (a pre-existing gap, confirmed while designing
this - `nodes.last_heartbeat_at`/`health` are stub columns with no writer
anywhere). Devices/nodes still get the full config column and appear in
the combined UI list/edit form (so the shape is exercised and stable),
just never actually evaluated for staleness - `apps/orchestrator`'s
watchdog only ever reads `GET /processes`, which never returns devices or
nodes at all, so this scope boundary falls out naturally rather than
needing an explicit filter.

### Orchestrator (`apps/orchestrator/src/processes/heartbeatControl.ts`)

The "Heartbeating Control" process kind, on the shared 1s tick like every
other kind - no second timer loop. Each tick: reads the same
`GET /processes` fleet snapshot, and for every process with a non-null
`warning`/`error` config (and not currently `stopped`), computes
`skippedTicks = floor((now - lastSeenAt) / TICK_INTERVAL_MS)` and
compares against that process's own configured thresholds - error takes
precedence over warning (same mutual-exclusivity convention as
`resourceMonitor.ts`'s critical/warning split). `TICK_INTERVAL_MS` lives
in its own dependency-free module (`tickInterval.ts`), not `index.ts`
itself, to avoid a circular import (same reasoning as `apps/api`'s
`processStateEvents.ts`).

**WEM entries are raised under "Heartbeating Control"'s own `process_id`,
not the stale entity's** - confirmed with the user before building this,
for two concrete reasons: `process_messages` has no FK for devices/nodes
at all, and a process whose own runner is genuinely broken can't reliably
report its own staleness (detecting that is the entire point of an
independent watchdog). Practical consequence worth remembering: a stale
Resource Monitor shows its red/yellow highlight on **Heartbeating
Control's** row, not Resource Monitor's own row.

Also sets `critical`/`warning` booleans on itself (row highlight),
alongside the WEM entries (list/Dashboard) - missed on the first pass,
caught immediately when live-tested against `resourceMonitor.ts`'s own
established pattern of setting both, not just one.

Batched heartbeat touch, not one HTTP call per process per second:
`index.ts`'s `tick()` collects every process id whose runner completed
*without throwing* this tick into one array, and calls
`apiClient.touchHeartbeats(ids)` once at the end - a single
`POST /processes/heartbeat`, pipelined into Redis server-side
(`heartbeatControl.touchHeartbeats`), not N round trips.

The silence is counted from Heartbeating Control's first run at the
latest (2026-11-07): after a restart (a deploy) the last-seen marks in Redis were
minutes old, and the first tick raised "hasn't sent a heartbeat in 82
ticks" for every process, Heartbeating Control itself included.
And for `ORCHESTRATOR_HEARTBEAT_STARTUP_GRACE_MS` (60 s, 2026-11-08) after
that first run no one's silence is judged at all: while the stack starts,
every process's first run comes late (each deploy still raised "Resource
Monitor: no heartbeat in 3 ticks" for half a minute).
The grace starts again whenever the watcher itself missed more than 3 ticks
(the API unreachable while a deploy restarts it - no heartbeat could get
through, so no one's silence is theirs).

### "Heartbeating control test" process

A dummy **permanent** process (deliberately **not** controllable) with its
own bespoke internal flag, `heartbeatTestSimulateFailure` - Redis-backed
(`heartbeat:test:{id}:simulateFailure` in `heartbeatControl.ts`), toggled
from a switch *inside* its own expandable detail panel, per the user's
own spec ("В розгортці процесу є тільки один свічер"). An earlier draft
of this got both of those wrong: it made the process `controllable` and
reused the generic `ON`/`OFF` status/action mechanism (reasoning: reuse
proven infrastructure instead of a bespoke one) - the user caught this
live on two counts: (1) the switch belongs inside the detail panel, not
promoted to the row as a side effect of being controllable, and (2)
`status` is a deliberately non-urgent, timer-only broadcast field
(section 24), which visibly lagged for exactly this "flip it and watch
the effect immediately" use case. Fixed by staying `permanent` (no
actions at all) and giving the process its own dedicated, instantly-
effective toggle - a `PUT /processes/:id/heartbeat-test-failure` endpoint
writing straight to Redis, read back via `GET /processes`'
`heartbeatTestSimulateFailure` field (present on every process record,
same as `heartbeatStopped`), with `HeartbeatControlTestPanel.jsx` managing
the switch's visual state **optimistically** in local component state -
it flips the instant the user clicks, never waiting on any broadcast or
reload to catch up, which is what actually fixes the lag (not merely
moving the switch's location).

Its runner (`heartbeatControlTest.ts`) throws while the flag is `true`.
This is a *second*, independent test lever alongside the general
`stopped` mechanism above - confirmed the two don't conflict:
- Toggling the internal flag simulates a genuinely dead heartbeat (the
  runner throws, `tick()` excludes it from the touch batch, "Heartbeating
  Control" naturally notices and escalates warning -> error) - tests the
  *detection/escalation* path end-to-end, through the real failure
  mechanism, not a synthetic bypass.
- Toggling its separate `stopped` flag (from the combined list, since
  it's the one entity seeded `stoppable: true`) pauses monitoring of it
  regardless of whether it's actually ticking - tests that *that*
  mechanism correctly suppresses alerts.

### UI (`apps/ui/src/views/processes/`)

`HeartbeatControlPanel.jsx` - the "Heartbeating Control" process's own
expandable detail panel (per the user's own spec: "в розгорнутій
компоненті процесу", not a separate page), reusing the existing
pagination/search toolkit (section 11) even though the underlying data
spans three REST resources merged server-side into one list. Type filter
(All/Processes/Devices/Nodes) + name search + `ResetFiltersButton`, a
table with an Edit (gear icon, matching the existing per-process
Settings-popup convention) opening `HeartbeatEditModal.jsx` (two threshold
rows, warning/error, each a ticks-count input + a level select that
includes "Off (not monitored)" as `null`), and a `Switch` per row wired to
the runtime `stopped` toggle - disabled entirely for a non-`stoppable`
entity (enforced both here and server-side).

`HeartbeatControlTestPanel.jsx` - its own switch (see above), plus the
explanation of what it does.

Two real bugs caught before shipping, both from live-testing rather than
lint/type errors:
1. The test process was originally seeded `permanent` with no runner
   registered in `RUNNERS` at all, meaning its heartbeat would *never* be
   touched by anything - it would show as maximally stale from boot
   instead of behaving normally until deliberately toggled off. First fix
   (superseded by the correction above) made it `controllable`; the
   final shape keeps it `permanent` with a runner that reads the bespoke
   flag instead.
2. That first fix's reuse of the generic ON/OFF mechanism both misplaced
   the switch (row-level, not inside the panel) and visibly lagged
   (non-urgent broadcast field) - caught directly by the user, fixed as
   described above.

Verified live end-to-end, after the correction: the panel's switch
flips instantly on click (no lag), and toggling it produced a
warning-level WEM under "Heartbeating Control" after 3 skipped ticks,
escalated to error-level (with `critical` row highlight) after 10, then
auto-resolved the instant it was switched back - all through the real
orchestrator tick loop, not simulated. The independent `stopped` toggle
was verified to correctly suppress alerts even while the test process's
own heartbeat stayed genuinely dead, confirming the two mechanisms don't
interfere with each other. Console clean throughout; state reset to
defaults afterward.

## 29. Logs page (new nav group, historical browser over the three log tables)

A read-only historical browser over the three append-only log tables that
already existed but had no query surface (`device_command_logs`,
`sensor_reading_logs` - section 22) plus `process_messages` (section 22/25,
which already had one via the notification center). New top-level sidebar
group **Logs**, containing `Live Events` (moved out of the Devices group -
same component, relocated to `apps/ui/src/views/logs/`) and the new
**Logs** page itself.

> **Renamed by the 2026-07-28 Device/Node correction (section 30):**
> `device_command_logs` → `log_command`, `sensor_reading_logs` →
> `log_device`, `process_messages` → `log_messages`; `deviceCommandLog.ts`
> → `commandLog.ts`, `sensorReadingLog.ts` → `deviceLog.ts`; routes moved
> to `GET /logs/commands` / `GET /logs/devices`; both tables also lost
> their `resource` column/filter (a Device is now atomic, so
> "which resource on this device" no longer exists - search is by device
> name only). `DeviceCommandLogsTab.jsx` → `CommandLogsTab.jsx`,
> `SensorReadingLogsTab.jsx` → `DeviceLogsTab.jsx`. The rest of this
> section otherwise still describes the current shape (filters, pagination,
> column layout) - only the names above changed.

### Backend

- `apps/api/src/commandLog.ts` / `deviceLog.ts` each gained a `list*Logs`
  function (device-name-search/date-range filters, paginated,
  `LEFT JOIN devices` for a display name - `device_id` is nullable,
  `ON DELETE SET NULL`, so a deleted device's history still shows with
  `device_name: null`). Same shape as `processMessages.listProcessMessages`.
- `apps/api/src/routes/logs.ts` - `GET /logs/commands` and
  `GET /logs/devices`. No third route for processes: the **processes tab
  reuses the existing `GET /log-messages`** (`scope: 'all'`) rather than
  duplicating a nearly-identical endpoint - `processMessages.ts` gained
  optional `from`/`to` ISO-timestamp bounds and `group_name` (joined from
  `process_groups`) for this purpose; the notification center popup
  (section 25) never sets `from`/`to` and is unaffected.
- New migration adds a `created_at` index to `process_messages`/
  `log_messages` (the other two log tables already had one from their own
  creation migrations) - this page is the first consumer to filter/sort
  that table by date range.

### Frontend

- `apps/ui/src/hooks/useServerPaginatedList.js` - the hand-rolled
  page/pageSize/items/total/loading/error/reload state
  `NotificationCenterModal.jsx` already used for its one server-paginated
  list, factored out since this page needed the identical pattern three
  more times. Takes `(fetcher, deps, {pageSize})`; resets to page 1
  whenever `deps` (the caller's own filter values) changes, same as every
  filter setter elsewhere in this app already does by hand. Distinct from
  `usePagination.js` (client-side slicing of an already-fetched array,
  section 12) - this one owns the actual network round trip.
- `apps/ui/src/components/table/DateRangeFilter.jsx` - two native
  `<input type="datetime-local">` fields (From/To). No date-range picker
  library exists in this app and this project's low-footprint/Raspberry Pi
  philosophy argues against adding one just for this - confirmed with the
  user (`AskUserQuestion`) rather than assumed.
  `utils/format.js`'s new `localDateTimeToIso()` converts the local-time
  input value to a UTC ISO string for the API.
- `apps/ui/src/views/logs/LogsList.jsx` - `CTabs`/`CTabList` (not
  `CTabContent`/`CTabPanel`, same reasoning as the Processes page, section
  23 - an inactive tab shouldn't keep its own fetch/pagination state
  mounted), three tabs: `CommandLogsTab.jsx`, `DeviceLogsTab.jsx`,
  `ProcessMessageLogsTab.jsx`. Devices/processes lists are fetched once at
  the page level and passed down for each tab's own selector.
- Each tab: its own relevant selectors (device/action for commands; device
  for devices; type/process for processes) + text search +
  `DateRangeFilter` + reload + `ResetFiltersButton`, then a plain table +
  `TablePagination` (page sizes `[20, 50, 100]`, matching the notification
  center's own append-only-log convention rather than the client-side
  toolkit's `[10, 25, 50]`, section 11).
- Columns deliberately differ per tab rather than forcing a uniform set -
  confirmed with the user that the "Group" column only makes sense for the
  processes tab (its Process Group) and that a per-row `activeSwitcher`
  toggle from the original request was a copy-paste mistake, not a real
  requirement (skipped entirely). The processes tab's rightmost column
  shows read/unread + who-dismissed-and-when (reusing the notification
  center's own avatar rendering, `utils/format.js`'s `userInitials()` now
  shared between both) purely as **information**, not an action - this tab
  is an audit trail, not a second inbox; dismissing a message still only
  happens from the header notification center (section 25).

### Deferred - freshness ("OK"/"ERROR") status column

The original request described a `status` column for the commands/devices
tabs meaning "was this value refreshed within its expected interval" (OK)
vs "overdue" (ERROR) - conceptually a per-device staleness check, similar
in spirit to Heartbeating Control (section 28) but for individual devices
rather than whole processes/nodes. **Not implemented** - there is no
existing "expected update interval" concept per device to check against,
and the user explicitly agreed to skip it for now rather than force a
design under this task's scope, asking only that it be written down as
future work. Whoever picks this up next should look at whether it
belongs as a new device config field (`devices.capabilities`?) or as its
own table, and whether Heartbeating Control's ticks-based model is
reusable here or genuinely a different shape (a device reading interval
isn't tied to the orchestrator's own tick loop the way a process's is).
Note also that after the 2026-07-28 correction (section 30), `log_device`
is no longer written from raw pings at all - see section 30 - so this
deferred feature would need to be rethought against whatever future
logging process ends up populating that table.

## 30. Device/Node model correction (Devices no longer bundle "resources")

A fundamental modeling error, present since the project's very first
device-related commits, was corrected on 2026-07-28: what this codebase
called a "Device" (in Postgres, `devices` table) was actually a **Node** -
a controller (e.g. an STM32) that has one or more **atomic** physical
devices attached to it (a button, a joystick, a relay, a sensor). What the
codebase called a "Resource" (a named value living under a Device, e.g.
`devices.capabilities.resources.Level`) was actually the **Device**
itself. A Device has exactly one interface/protocol and one value - it is
never a bundle. A physical assembly like an I2C joystick-with-
microcontroller-on-a-board still counts as one Device if the software only
ever addresses it as a single data stream; four separate buttons wired
independently are four separate Devices.

This was not a rename - the two concepts nest the opposite way from how
they were originally implemented (a "Device" used to contain "Resources";
now a **Node** contains **Devices**), so the correction touched the
Postgres schema, Redis key shapes, REST routes, RabbitMQ routing keys,
WebSocket envelopes, the EdgeX device-profile layer, the orchestrator, and
the UI. It was executed as six phases, each with its own live
verification (curl, psql, browser, raw WebSocket scripts) before moving
to the next - no phase was taken on faith.

### The corrected model

- **Device** = atomic physical device. One interface/protocol, one value.
  Examples: a button, a joystick, a relay, a single-channel sensor, a
  display, a microcontroller running its own firmware. `devices` table,
  now with a `node_id` foreign key (nullable - a Device can attach
  directly, see below) instead of the old flat `capabilities.resources`
  map; `devices.capabilities` is now a flat shape
  (`{edgexResource?, readOnly?, min?, max?, step?}` - see section 7) with
  no "resource" dimension at all.
- **Node** = a controller multiple atomic Devices attach to (e.g. an
  STM32). New `nodes` table (`id`, `name`, `forbidden` jsonb - the
  Model State Validator's forbidden-state rules, moved here from
  per-Device since a rule like "heater and cooler can't both be on" is a
  property of the physical assembly, not of either Device alone -
  section 7). A Device's `node_id` is nullable: Devices and Nodes can both
  connect to the computer directly or through each other, over multiple
  interfaces/drivers simultaneously, via EdgeX Foundry as the common
  ingestion gate ("EdgeX Gate") - the Node is an organizational/safety
  grouping, not a required transport hop.
- **"Resource" is eliminated** as a concept everywhere in the stack. It
  never referred to a real independent thing - it was this codebase's
  incorrect name for what should have been a whole separate Device.
- The Virtual Node Runtime / simulator (section 5) simulates the entire
  connected hardware network, matching this model directly: each virtual
  EdgeX device already corresponded 1:1 with a single value even before
  the correction (`backendFor()` resolves physical/virtual per EdgeX
  device) - this was the concrete evidence that the bundling was
  architecturally wrong, not merely a naming/cosmetics issue.
- Network topology is a star: one Device uses exactly one transport at a
  time. This correction is a pure data-model change - no transport/
  networking-layer code changed.

### Log tables renamed and re-scoped

Three append-only log tables (section 22/29), renamed to match the
corrected model and to drop the now-nonexistent `resource` dimension:

| Old name               | New name      | Change                          |
|-------------------------|---------------|----------------------------------|
| `sensor_reading_logs`   | `log_device`  | dropped `resource` column        |
| `device_command_logs`   | `log_command` | dropped `resource` column        |
| `process_messages`      | `log_messages`| name only (column shape unchanged) |

Migration `1690000000032_rename-log-tables.ts` renamed each table plus
every dependent sequence/index/constraint via explicit raw SQL (Postgres's
`ALTER TABLE ... RENAME` does **not** cascade to these) - the old/new
names for each were captured from `pg_indexes`/`pg_constraint` directly
before writing the migration, and the full `up`/`down` round trip was
verified live with zero errors and zero data loss.

**`log_device` is no longer written from device pings at all.** Before
this correction, every sensor-reading tick was logged unconditionally.
The user's explicit instruction was to remove this behavior completely
now, rather than build an immediate replacement: `dualDevicesModel.ts`'s
`publishReading()` no longer calls into any log-writing function. A
future **configurable process** (one or several, per rule/schedule - not
yet designed) will be added later to populate `log_device` selectively.
Until then the table exists (renamed, schema-correct) but nothing writes
rows into it via this path; `log_command` is unaffected and still logs
every write, same as before.

### What changed, by layer

- **`apps/device-service` (Go, EdgeX profiles)** - the bundled
  `Rasbora-Example-Virtual.yaml` profile (one EdgeX device, four
  deviceResources: Temperature/Heater/Cooler/Switch) split into four
  single-resource profiles (`Rasbora-Example-{Temperature,Heater,
  Cooler,Switch}.yaml`) and four separate `deviceList` entries in
  `res/devices/example-devices.yaml`, each with its own
  `protocols.backend.mode`. The 10s Temperature autoEvent moved to the
  Temperature entry only.
- **Postgres** - `nodes` table added (`forbidden` jsonb); `processes`
  gained `node_id`; `devices.capabilities` flattened (light-regulator-01,
  active-buzzer-01 rewritten in place); the old bundled
  `example-virtual-sensor-01` row replaced by one `example-thermal-node`
  Node row + four Device rows; `processes.config` for the
  temperature-control/temperature-monitor kinds gained explicit
  `sensorDeviceId`/`heaterDeviceId`/`coolerDeviceId` role mappings (a
  process addresses specific Devices by id now, not "the bundled device's
  named resources"); the three log tables renamed as above. See migrations
  `1690000000028`-`1690000000033`.
- **`apps/api`** - `edgex.ts`'s `readResource`/`writeResource` →
  `readValue`/`writeValue` (`resource` param → `commandName`);
  `validator.ts` rewritten around `{device, equals}` pairs instead of
  `{resource, equals}`, evaluated against a Node's `forbidden` list
  instead of a Device's; `dualDevicesModel.ts` rewritten so every function
  and every Redis key (`dvm:{deviceId}:...`, `state:{deviceId}`) is keyed
  by Device id alone (section 6 already reflects this); `commandLog.ts`/
  `deviceLog.ts` renamed from `deviceCommandLog.ts`/`sensorReadingLog.ts`;
  `routes/devices.ts` rewritten around single-value Devices (`GET
  /devices/:id` now returns `value`/`valueType`/`units`/`dualState`
  directly, no `resources` map) with Node-scoped `checkForbidden()`;
  `messaging.ts`'s `DeviceEventEnvelope` dropped its `resource` field,
  RabbitMQ routing key format changed from
  `device.<id>.<resource>.updated` to `device.<id>.updated`.
- **`apps/messaging-gateway`** - not originally in scope for this
  correction but necessarily touched: its Redis state-snapshot reader and
  WS fan-out were both coupled to the old `resource`-keyed shapes
  (`redis.ts`'s `CachedState`, `server.ts`'s envelope construction) and
  had to be updated to match `apps/api`'s new key/envelope formats.
- **`apps/orchestrator`** - `apiClient.ts`'s `DeviceRecord` is now
  `{id, value}` (was `{id, resources}`); `setResourceAuto(deviceId,
  resource, value)` → `setDeviceAuto(deviceId, value)`;
  `temperatureControl.ts`/`temperatureMonitor.ts` read their target
  Devices via the new `process.config.sensorDeviceId`/`heaterDeviceId`/
  `coolerDeviceId` role mapping instead of one bundled device's named
  resources; `activeBuzzer.ts` calls `setDeviceAuto` directly.
- **`apps/ui`** - `DeviceDetail.jsx` and `DevSimulator.jsx` rewritten
  around a single value per Device (`DevSimulator.jsx`'s per-device
  resource table collapsed to one row per Device via a new
  `DeviceSimulatorRow` component); `TemperatureProcessPanel.jsx` now makes
  three separate `useDeviceLiveState`/`getDevice` calls (one per role);
  `ActiveBuzzerPanel.jsx` reads `live.value`/`device.value` directly (was
  `live.Buzzer`/`device.resources?.Buzzer?.value`); Logs page tabs and
  Live Events (section 29) lost their Resource filters/columns entirely.
- **`devices/` design-time layout (section 7)** - first real use of the
  node-attached shape,
  `devices/nodes/example-thermal-node/{node.yaml,safety.yaml,devices/
  {temperature,heater,cooler,switch}/}`, each device directory following
  the same `contract.schema.ts`/`edgex-device-profile.yaml`/`safety.yaml`/
  `config/default-state.yaml`/`docs/README.md`/`tests/README.md`/
  `CHANGELOG.md` template already established by
  `devices/standalone/actuator/light-regulator`. New convention established here
  (no prior precedent existed): a node-attached Device's own `safety.yaml`
  is always empty - a cross-device forbidden-state rule (e.g. "heater and
  cooler can't both be on") is declared once, on the **Node's**
  `safety.yaml`/`nodes.forbidden`, not duplicated onto each Device
  involved.

### Bugs found and fixed along the way (not part of the original scope, but caused/exposed by this work)

- EdgeX core-command always returns `Bool`-typed readings as the literal
  string `"false"`/`"true"`, never a JSON boolean - `normalizeReading()`
  in `edgex.ts` previously only normalized numeric types; extended to also
  convert Bool strings, otherwise a freshly-read (never
  Dual-Devices-Model-written) Bool Device's `currentValue === true` checks
  silently always failed. Pre-existing bug, unrelated to this correction
  except that rewriting `edgex.ts` surfaced it.
- `dualDevicesModel.ts`'s `publishReading()` still called `logReading()`
  after the mechanical "drop the resource parameter" pass (an oversight,
  caught at the start of the phase touching the orchestrator) - the user's
  instruction was to remove the call entirely, not just adapt its
  signature; fixed and verified via a before/after `log_device` row-count
  check across a `/simulate` call.
- `GET /devices/:id` initially returned only a bare `value` (an oversight
  from the same pass, caught one phase later while updating the UI),
  losing the `valueType`/`units` metadata the UI needs to choose
  Bool-checkbox vs numeric-stepper rendering and to display units; fixed
  by returning `value`/`valueType`/`units` as sibling fields.
- `LiveEvents.jsx` (section 29) - not in this correction's original file
  list, since it was built earlier in the same session after the
  correction's own plan had already been written - broke silently (its
  Resource filter/column always showed empty) once the WS envelope
  dropped `resource`; caught live in the browser and fixed by removing the
  Resource filter/column entirely.

## 31. Extension points (target projects add DNPs/commands/UI without forking)

A target project (e.g. `../rasbora-smart-home`, sibling repo, the
reference example - see `docs/CREATING_A_TARGET_PROJECT.md` for the
manual bootstrap checklist) adds its own private DNPs, command routes,
and device UI without modifying or forking this repo. Built-in
(Library) DNPs use the exact same mechanism a private plugin would - no
special-casing "official" vs "private" anywhere below.

- **`apps/orchestrator`'s process-plugin loader** (`src/processPlugins.ts`,
  `loadProcessPlugins()`) - same runtime directory-scan pattern as
  `apiPlugins.ts` below: scans `EXTRA_PROCESS_PLUGINS_DIR` (env, a target
  project's own `plugins/`, mounted read-only) for any `process.ts` file,
  dynamic-imported directly (no build step, same Node 22 native
  TypeScript stripping). A file's default export is `(register, {
  apiClient, logger }) => void` - deliberately receiving its dependencies
  as plain function arguments rather than importing them from
  `@rasbora/orchestrator`, the same reason `apiPlugins.ts`'s Fastify
  plugins receive `app` as an argument: it sidesteps Node module
  resolution ever needing to find that package from an arbitrary mounted
  file path. `register(kind, runner)` forwards straight into
  `processRegistry` (`src/processRegistry.ts` - `register(kind, runner)`/
  `get(kind)`, a `Map` under a small API), the same one
  `registerBuiltinProcessKinds()` (`src/server.ts`) populates for the
  built-in kinds - `loadProcessPlugins()` runs right after it, inside
  `startOrchestrator()`. `rasbora-smart-home/plugins/
  temperature-control/process.ts` is the first real worked example
  (moved out of this repo's own orchestrator entirely - see this
  section's note in section 10). `processRegistry` is still exported via
  `package.json` (`./processRegistry`, a real `file:` npm dependency
  would work too, for a target project wanting tighter integration) but
  the plugin loader above is the recommended path - it needs no
  npm package/Dockerfile of the target project's own, matching every
  other extension point's low ceremony. `apiClient`'s own generic
  `request<T>(path, options)` (added section 71) is a plugin's own way to
  reach its private API routes (the point above) - the same `request()`
  every already-typed `apiClient` method already uses internally, rather
  than adding a one-off typed method here for each private route as it
  comes up.
- **`apps/ui`'s `deviceTypeRegistry`** (`src/deviceTypeRegistry.js`) -
  plain objects `deviceControls`/`deviceSimulators`, written to via
  `registerControl`/`registerSimulator`, read via bracket access
  (`deviceControls[type]`) rather than a getter - `react-hooks/
  static-components` flags a component obtained through a function call
  as "created during render" even when the call is a pure lookup.
  Built-ins register from `builtinDeviceTypes.js` (imported once,
  side-effect, from `index.jsx`); a target project's own types register
  the same way from its own `plugins/*/ui/register.js` - see the UI
  point below for how that file gets bundled in at all.
- **`apps/ui`'s `processTypeRegistry`** (`src/processTypeRegistry.js`,
  added section 71) - the process-kind sibling of `deviceTypeRegistry`
  above, same shape: `processPanels`/`processSettingsSections`/
  `processSettingsConfigFields`, `registerPanel`/`registerSettingsSection`,
  built-ins from `builtinProcessTypes.js`, a target project's own kinds
  from the SAME `plugins/*/ui/register.js` file device types use (one
  file can call both registries).
- **`apps/api`'s command-API plugin loader** (`src/apiPlugins.ts`,
  `loadApiPlugins()`) - recursively scans `config.apiPlugins.
  builtinDevicesDir` (`/workspace/devices`, Library - `devices/` is
  copied into the runtime image specifically for this, see the
  Dockerfile) and, if set, `config.apiPlugins.extraDir` (env
  `EXTRA_API_PLUGINS_DIR`, a target project's own `plugins/`, mounted
  read-only), for any `api.ts` file. Each one is dynamic-imported
  directly - **Node 22 strips TypeScript types natively, no build step
  needed** (verified directly: `node hello.ts` and a dynamic `import()`
  of a raw `.ts` file both work out of the box in the `node:22-alpine`
  image this repo uses). A file's default export must be a plain Fastify
  plugin (`export default async function(app) {...}`), registered via
  `app.register()` - same shape every `routes/*.ts` in this app already
  exports. Only needed when the generic Device API (write/auto/simulate)
  and Process API aren't enough; nothing in the Library needs one today.
  A target project's own private route can't reach this repo's own
  `apps/api/src/db.ts` `pool` via a relative import (loaded via a plain
  runtime `import()` from an arbitrary on-disk path, same as
  `process.ts` below) - `loadApiPlugins()` passes its own already-open
  shared `pool` as the plugin's own Fastify `opts` instead
  (`app.register(mod.default, { pool })`), the same "receive
  dependencies as arguments, don't import them" reasoning
  `process.ts`'s own `apiClient`/`logger` injection already uses
  (section 71) - a bare `import { Pool } from "pg"` from that file's own
  on-disk location fails at runtime regardless (`ERR_MODULE_NOT_FOUND` -
  `pg` is only hoisted under this package's own `node_modules`).
- **`apps/api`'s Library Catalog private node-type packages**
  (`src/libraryCatalog.ts`'s `syncLibrary()`, added section 71) - a
  target project's own `plugins/devices/<type>/` and `plugins/nodes/
  <type>/` (full packages - `node.yaml`/`library.json`/`icon.svg`/
  `firmware/` for the node case) sync into `library_items` the same way
  this repo's own `devices/standalone/`/`devices/nodes/` do, kind
  `"device"`/`"node"` respectively - `library_items.id` (not
  `folder_path`) is the `ON CONFLICT` key, so a package that moves
  between a public and private location updates its existing row rather
  than duplicating one.
- **`apps/device-service`'s `EXTRA_RES_DIR`**
  (`internal/extrares/extrares.go`, `Merge()`) - the EdgeX SDK's
  `Device.ProfilesDir`/`DevicesDir` config keys are each exactly one
  directory, read once inside `startup.Bootstrap` with no exposed hook
  to add a second source (`internal/provision` isn't importable outside
  the SDK module - confirmed by reading the SDK source directly, not
  assumed). `Merge()` symlinks `*.yaml`/`*.yml` from
  `$EXTRA_RES_DIR/profiles`/`$EXTRA_RES_DIR/devices` into this service's
  own `./res/profiles`/`./res/devices` **before** `startup.Bootstrap`
  runs - the only integration point available without forking the SDK.
  Fails loudly on a filename collision rather than silently shadowing a
  built-in file. No-op if `EXTRA_RES_DIR` is unset.
- **`apps/ui`'s build-time plugin glob** (`src/pluginDeviceTypes.js`) -
  `import.meta.glob('plugins/*/ui/register.js', { eager: true })`. Vite
  bundles the UI into one static file at build time, so this is the one
  extension point that genuinely cannot be runtime-loaded the way the
  three above are - `import.meta.glob` is Vite's own build-time
  equivalent of a directory scan. Resolves through a new `vite.config.
  mjs` alias, `plugins/` -> repo-root `plugins/` (same convention as the
  existing `devices/` alias) - verified live with a throwaway spike
  (temporary alias + glob + marker file, a real `vite build`, grepped
  the output bundle for the marker) that `import.meta.glob` resolves
  through a custom alias the same way a static import already does, not
  assumed. A target project's own `plugins/<name>/ui/register.js` is a
  plain side-effect file (same style as `builtinDeviceTypes.js`),
  importing `deviceControls`/`deviceSimulators` via a path that only
  resolves correctly inside the merged build-time tree a target
  project's **own** `apps/ui/Dockerfile` assembles (this repo's own ui
  Dockerfile can't be reused unmodified the way api/orchestrator/
  device-service's can - see `docs/CREATING_A_TARGET_PROJECT.md` section
  6 for the exact Dockerfile/build-context shape). `plugins/` is empty
  in this repo (reserved, section 2/4) - zero matches, so this is a
  no-op for this repo's own build.
- **Not designed yet**: a genuine Dashboard *widget* host (a standalone
  tile on the Dashboard page, not tied to one device's own page) -
  Dashboard is still tabs/entities (section 23), not a composable widget
  grid. The same `register.js`/glob mechanism will apply once one
  exists.
- **Deliberately not part of this list**: Postgres schema/seed data. A
  target project's own migrations are just its own separate SQL/
  node-pg-migrate run against the same database, independent of this
  repo's migration sequence - no extension point needed since nothing
  here gates it. (This repo's own migrations used to unconditionally
  seed demo/smoke-test fixtures into every target project - fixed
  2026-07-29, see `SEED_DEMO_FIXTURES` below.)
- **`SEED_DEMO_FIXTURES`** (env, `apps/api/migrations/
  1690000000034_gate-demo-fixtures.ts`) - unset/false (`.env.example`
  default, every target project) deletes `light-regulator-01`/
  `active-buzzer-01`+its process/`heartbeat-control-test` right after
  they're seeded; `true` (this repo's own local `.env`) leaves them.
  `temperature-control`/`temperature-monitor` are handled differently
  (migration `1690000000035`, unconditional, scoped to this repo's own
  `example-thermal-node-01` by `node_id` - **not** by `kind`, which
  would also match a target project's own same-kind process plugin, a
  real bug caught live building `rasbora-smart-home`'s temperature-
  control example) - their process CODE moved out of this repo entirely
  (section 10's note), so there is no runner left here to seed rows for
  even with the flag on.
- **`make new-project`** (`Makefile`, `scripts/new-project.sh`,
  `templates/target-project/`) - generates a new target project from
  the template (placeholders filled in: display name, a slug derived
  from the target folder's own name, `RASBORA_SOURCE_PATH` computed
  relative to wherever it's generated, `RASBORA_VERSION` from this
  repo's own `package.json`). Automates `docs/
  CREATING_A_TARGET_PROJECT.md` sections 1-4 (directory/git, both
  compose files, `.env`) - sections 5-7 (the extension points
  themselves) stay manual, since what goes there depends entirely on
  what's being built. Verified live end-to-end (generate, fix the
  inevitable port collision with an already-running project by hand,
  `make up-all`): a fresh project shows its own custom name in the UI
  and has exactly the two base system processes, zero devices.

## 32. Data Logger (`data-logger` process kind)

A permanent System process deciding what/when to write to `log_device`,
closing the gap the 2026-07-27 Device/Node correction (section 30) left
open on purpose: the old unconditional per-tick write from
`dualDevicesModel.publishReading` was removed outright, with a note that
"a future configurable process will decide what/when to log" - this is
that process. Built with Heartbeating Control (section 28) as the
explicit architectural template, confirmed with the user before starting.

Devices only, not Nodes - a Device is atomic (exactly one value, section
30), a Node has none to log. This is the one structural place Data
Logger's combined list differs from Heartbeating Control's three-way
processes+devices+nodes merge. Further narrowed to `readOnly` Devices
only (`listDataLoggerControls`'s `WHERE (capabilities->>'readOnly')::
boolean IS TRUE`, added after the user caught `active-buzzer-01` - a
writable actuator - showing up in the list): a device you command isn't
"providing data" the way a sensor's reading is, so a non-`readOnly`
Device is excluded from this list entirely, not merely shown disabled.

### Config vs runtime split

`devices.data_logger_control` jsonb column:
```ts
{ writeEnabled: boolean,
  periodSeconds: number | null,
  warning: { numberSkippedPeriods: number, level: number } | null,
  error:   { numberSkippedPeriods: number, level: number } | null }
```
`numberSkippedPeriods` counts overdue periods **of this device's own
`periodSeconds`**, not raw system ticks - a deliberate difference from
Heartbeating Control's `numberSkippedTicks`, confirmed with the user
after they connected it to how live values already carry a
timestamp in Redis (`state:{deviceId}`'s `updatedAt` -
`dualDevicesModel.ts`) - that key has no TTL though, so Data Logger
tracks its own last-write time independently (below) rather than reusing
it; "is the cached live value fresh" and "is the historical log current"
are different questions with different producers. `writeEnabled` is
never accepted verbatim from a client - forced `false` server-side
whenever `periodSeconds` is (or becomes) `null`
(`apps/api/src/dataLoggerControl.ts`'s `updateDataLoggerControl`/
`setWriteEnabled`), matching the user's own spec ("може бути порожнім -
свічер OFF+disable") without relying on the UI to enforce it.

The "Data Logger" process's own two global switches live in its
`processes.config` instead of a new dedicated table (there are exactly
two booleans, and they belong to this one process - same reasoning as
temperature-control keeping `min`/`max` on its own row):
```ts
{ errorWarningEnabled: boolean, tickLoggingEnabled: boolean }
```

Live/runtime state is Redis, same "plain last-write-wins timestamp, not
TTL" reasoning as Heartbeating Control's `lastSeen` (a threshold in
"skipped periods" can't be represented by one fixed TTL):
- `data-logger:{deviceId}:lastLoggedAt` - set by
  `apps/api/src/dataLoggerControl.ts`'s `touchLastLoggedAt`, called from
  `POST /devices/:id/log` right after a successful `log_device` write.

### API

- `GET /data-logger-controls` - every device, sorted by name
  (`{id, name, dataLoggerControl, lastLoggedAt}`).
- `PATCH /data-logger-controls/:deviceId` - body
  `{periodSeconds, warning, error}`.
- `PUT /data-logger-controls/:deviceId/write-enabled` - body
  `{writeEnabled}`; 400s (`NoPeriodConfiguredError`) if `periodSeconds`
  is `null` and the caller tries to enable it - enforced here, not just
  a disabled switch in the UI, same pattern as Heartbeating Control's
  `NotStoppableError`.
- `GET`/`PATCH /data-logger-controls/settings` - the process's own two
  global switches (registered before the `:deviceId` routes so
  `"settings"` is never matched as a device id).
- `POST /devices/:id/log` (`routes/devices.ts`) - reads the device's own
  current live value the same way `GET /devices/:id` does, writes it via
  the already-existing (previously unused) `deviceLog.logReading`, and
  touches `lastLoggedAt` in the same call. `apps/orchestrator` calls this
  once per due device per tick rather than duplicating the EdgeX read
  itself - it never talks to EdgeX/Postgres/Redis directly (section 4).

### Orchestrator (`apps/orchestrator/src/processes/dataLogger.ts`)

Every tick, for each device with `writeEnabled` and a `periodSeconds`:
1. **Tick-resolution guard**: if `periodSeconds` is at or below one tick
   and `tickLoggingEnabled` is `false`, the device is skipped entirely
   this tick - no write attempt, no staleness evaluation, deliberately
   silent (not itself a warning). This is the direct answer to the user
   recalling the old unconditional-write behavior producing "thousands of
   records": tick-resolution logging now requires an explicit, global,
   off-by-default opt-in, meant for a deliberately chosen few critical
   devices, not a blanket setting.
2. **Write if due**: compares elapsed time since `lastLoggedAt` (never
   logged = always due) against `periodSeconds`; if due, calls
   `POST /devices/:id/log` and treats `lastLoggedAt` as "now" for the
   next step - a healthy device that just logged successfully always
   evaluates as zero periods overdue immediately after, so routine
   logging never produces a spurious one-tick warning blip. A failed
   write (device unreachable etc.) leaves the old `lastLoggedAt`
   in place, so the overdue check below picks it up honestly.
3. **Overdue check** (only if `errorWarningEnabled`): skipped-periods
   count vs. `warning`/`error` thresholds, error taking precedence over
   warning - same mutual-exclusivity convention as
   `resourceMonitor.ts`/`heartbeatControl.ts`. Raised under the **Data
   Logger process's own id**, not the overdue device's - `log_messages`
   has no FK for devices at all, same reasoning as Heartbeating Control's
   watchdog-reports-under-its-own-id convention (section 28).

Defaults seeded (migration `..._add-data-logger`): `warning` at 1 skipped
period, `error` at 2 - the user's own explicit numbers, given directly
rather than inferred.

### UI

`apps/ui/src/views/processes/DataLoggerPanel.jsx` - lives entirely
inside "Data Logger"'s own expandable process row (no separate page,
same convention as every other system process's panel), two `Switch`
toggles at the top for the global settings, then the combined device
list below reusing the standard filter/search/pagination toolkit
(section 11): Name/Period/Warning/Error columns, a gear `IconButton`
opening `DataLoggerEditModal.jsx` (period input - placeholder `60.00`,
step `0.01` - plus the same paired `ThresholdRow` shape as
`HeartbeatEditModal.jsx`, just `numberSkippedPeriods` instead of
`numberSkippedTicks`) and a write/ignore `Switch`, disabled whenever
`periodSeconds` is `null`.

### Verified live

Not just config wiring - a real fault-injection round trip: configured
`light-regulator-01` at a 3s period, confirmed real `log_device` rows
landing on schedule via `GET /logs/devices` (`source: "data-logger"`),
confirmed zero false-positive warnings while healthy, then stopped
`apps/device-service` outright - `critical` flipped `true` on the Data
Logger process within two periods with an accurate
`overdue_device_{id}` WEM entry, and cleanly auto-resolved (`critical`
back to `false`, message gone) within one period of restarting
`device-service`. UI verified in a real browser: both global switches,
the per-device list, the edit popup (period placeholder renders exactly
as specified), and the write/ignore switch's disabled-until-configured
state all behave correctly; console clean.

## 33. Library Catalog (browsable/searchable index over `devices/`)

A read-only, breadcrumb-navigated browser over `devices/`'s design-time
layout (section 7) - "nodes and libraries convenient to keep in one
[searchable] table", per the user's own spec, 2026-08-01. Forced the
section 7 restructuring documented there: a Device can no longer live
inside a Node's own folder, since a category/browsable-item tree needs
every node to be independently movable/categorizable without touching
any other node's folder. Categories/items are managed by moving folders
in git and editing their descriptor files - this feature has no
create/edit/delete UI of its own, it's a cache of what the filesystem
currently says, rebuilt by a sync.

### Filesystem convention

Any folder under `devices/standalone/` (kind `device`) or `devices/nodes/`
(kind `node`) - two independent trees, never merged - is exactly one of:

- **A leaf item** - has its own `library.json`:
  `{id, name, description}`. `id` is developer-assigned once, when the
  DN is created, and never changes afterward, even if the folder is
  renamed or moved to a different category (AGENTS_TO_DO.md, 2026-08-01:
  "генеруємо, коли створюємо DN... і він не змінюється потім") - this is
  the catalog's real identity, not the folder path. Not recursed into
  further - `config/`, `docs/`, `tests/`, etc. underneath are that DN's
  own implementation detail, not catalog structure. An optional
  `icon.svg`/`icon.png` alongside `library.json` is shown in the browser
  if present, a generic fallback icon otherwise.
- **A category** - has its own `category.json`: `{name, description}`,
  plus the same optional icon convention. Recursed into - arbitrary
  nesting depth, subcategories and leaf items mixed freely inside one
  category.
- **Neither** - a plain pass-through folder (e.g. `devices/standalone/`
  itself has no descriptor of its own) - recursed into, contributing no
  row, its children attach to whatever the *nearest actual category
  ancestor* was (or the tree root, if none).

Moving a DN to a different category is exactly `mv` the folder plus
re-running the sync - there is no "rename" tracking, a folder that no
longer exists at its old `folder_path` is just deleted and (if it still
exists somewhere else) picked back up fresh under its new path, matched
back to its existing catalog row purely by its own `id`.

A Node type's `node.yaml` carries an additional `supports:` list (device-
type names it's typically paired with, section 7) - read straight into
`library_items.supports` for node items, purely informational, nothing
at runtime enforces it.

### Sync (`apps/api/src/libraryCatalog.ts`)

`syncLibrary()` walks `devices/standalone/` and `devices/nodes/` under
`config.apiPlugins.builtinDevicesDir` (reused as-is from the Command-API
extension points config, section 31 - no new env var), plus, if
`config.apiPlugins.extraDir` is set, a target project's own private
`plugins/` (scanned flat, kind `device` only - there's no private-node
equivalent of `devices/nodes/` today). Upserts `library_categories`/
`library_items` (`ON CONFLICT (folder_path)`/`ON CONFLICT (id)` -
category rows keep a stable numeric id across re-syncs, item rows keep
their developer-assigned one), then deletes any row whose `folder_path`
wasn't seen this pass - a full, cheap, idempotent rebuild, safe to run
any time.

Runs once automatically on every `apps/api` startup (the user's own
spec: "метод аналізу... повинен запускатися автоматично при билді
проекту" - same idempotent-on-every-start convention as
node-pg-migrate's migrations; a sync failure is logged, not fatal, so it
can never block the API from starting), and on demand via
`POST /library/sync` (the page's own Sync button) for a same-session
folder move.

### API (`apps/api/src/routes/library.ts`)

- `POST /library/sync`
- `GET /library/browse?kind=device|node&categoryId=` - one folder
  level's worth of children (subcategories and leaf items mixed, sorted
  by name) plus the breadcrumb trail up to the root; `categoryId`
  omitted means the root of `kind`'s own independent tree.
- `GET /library/search?kind=device|node&q=` - flat, cross-category
  `ILIKE` on name/description (the user's own explicit goal: "зручно
  для пошуку").
- Every item in both responses carries `usedInProject` - `type_name`
  (the folder's own basename, tracked separately from the free-text
  `name`) checked against this same running instance's own live
  `devices`/`nodes` registry (`SELECT DISTINCT type`), confirmed with
  the user as the intended scope ("Postgres DN-реєстр тієї ж запущеної
  UI-інстанції") over a source-code-only "is this referenced anywhere"
  check.

Icons are served statically, not stored in Postgres - `library_items.
icon_path`/`library_categories.icon_path` are pre-built URLs like
`/library-assets/library/standalone/heater/icon.png`, matching two
`@fastify/static` mounts registered in `server.ts` (`/library-assets/
library/*` -> `builtinDevicesDir`, `/library-assets/private/*` ->
`extraDir` when set) - `decorateReply: false` on every registration
after the first avoids `@fastify/static`'s "sendFile decorator already
added" error.

### UI (`apps/ui/src/views/library/LibraryBrowser.jsx`)

New top-level nav item "Library" (alongside Nodes/Devices/Dev Simulator).
A Devices/Nodes button-group switch (two independent trees, never
merged in one view) at the top, a Sync button, a search box, and below
that either the breadcrumb-driven category browser or (while a search
term is active) the flat search results. The breadcrumb strip is
modeled directly on `sevenstime-backoffice`'s `web-interface/src/views/
base-elements/Categories.js` - same "Root / Cat1 / Cat2" clickable path
plus an up-arrow image, that exact `up.png` asset copied verbatim into
`apps/ui/src/assets/images/` per the user's explicit preference over the
equivalent already-in-use CoreUI `cilArrowTop` icon. Unlike that
reference component, there is deliberately no add/edit/delete category
UI here at all - only the browsing/table/breadcrumb half of it applies,
since this catalog's data comes from git, not form submissions.

### Verified live

Not just the two demo items - a real throwaway category+item pair
(`devices/standalone/_synctest/category.json` + a nested `dummy-item/
library.json`) copied into the running `api` container, synced (`1
category, 8 items` - 7 real + 1 dummy, across both kinds), confirmed via
`GET /library/browse` that the category appeared at the tree root and
the dummy item appeared correctly nested one level inside it with the
right breadcrumb, then the folder was removed and re-synced - both rows
disappeared (orphan cleanup), counts back to `0 categories, 7 items`
(6 devices + 1 node). `usedInProject` cross-checked directly against
`GET /devices`'s live `type` values (`active-buzzer`/`light-regulator`
- the only two demo devices actually seeded in this instance - correctly
`true`; the four relocated thermal device types, not seeded here right
now, correctly `false`). UI verified in a real browser end to end: kind
switch, breadcrumb navigation into and back out of a category, search,
and the Sync button's own success message; console clean throughout.

## 34. Node Groups and Device Groups (logical/business groups, distinct from Library categories)

Two new group entities (AGENTS_TO_DO.md, 2026-08-01), unrelated to the
Library Catalog's filesystem-driven categories (section 33) or the
Processes page's three group entities (section 23) - these group
*registry* rows (`nodes`/`devices`), not library items or processes, and
are entirely admin-managed through the UI, not derived from disk or from
process membership.

The two shapes intentionally differ, mirroring section 23's own finding
that "group of X" isn't one relationship shape:

- **Node Groups** (`node_groups` + `nodes.group_id`,
  `routes/nodeGroups.ts`) - single-FK, exactly like Process Groups
  (section 19). A Node models one physical workplace served locally by
  one group of Nodes, so it belongs to at most one Node Group at a time.
  `group_id` is nullable (unlike `processes.group_id`, which is `NOT
  NULL` with a backfill) - existing Nodes predate this feature and have
  nothing to backfill from; `ON DELETE RESTRICT` plus a pre-check in
  `routes/nodeGroups.ts`'s `DELETE` (mirroring `processGroups.ts`'s
  `withDeletable()`/"group is not empty" idiom exactly) keeps a
  non-empty Node Group from being deleted.
- **Device Groups** (`device_groups` + `device_device_groups`,
  `routes/deviceGroups.ts`) - many-to-many, like Tab/Message Groups
  (section 23). A Device models a logical workplace and can be in
  several Device Groups at once - the user's own examples: a siren
  shared between a "fire" and "intrusion" group, or lighting and
  indication grouped together. Freely deletable via `ON DELETE CASCADE`,
  no emptiness rule, no ordering.

A Device's Node assignment (`devices.node_id`, single/nullable) is
unchanged from the 2026-07-27 Device/Node refactor (section 30) - a
device may or may not belong to a node, independent of which Device
Groups it's in.

### Two different "Config" concepts, per the user's own clarification

> "Маппінг груп і нод пристрою відбувається в Config попапі кожного
> елемента DN. Редактор груп - на сторінці в Config."

- **Page-level Config button** (`NodesList.jsx`/`DevicesList.jsx`, left
  of the filter row's Reset Filters button, same `cilSettings` icon as
  every other Settings/Config trigger in this app) opens
  `GroupsConfigModal` - a new, thin `CModal` wrapper around the existing
  `NamedListManager` (unmodified, reused as-is). This is the group
  *list* editor: add/rename/delete Node Groups or Device Groups. Popup
  form, not a Settings tab - Nodes/Devices have no Settings tab of their
  own the way the Processes page does (section 19's `SettingsTab.jsx`),
  so `GroupsConfigModal` is the popup-chrome equivalent of that inline
  `CCard` usage.
- **Per-row Settings button** (Actions column, same position/icon as
  `ProcessesTable.jsx`'s per-process Settings button) opens a per-item
  popup that assigns *this* item's own group membership:
  `NodeSettingsModal` (single group `CFormSelect`, since a Node has at
  most one) or `DeviceSettingsModal` (group `CFormCheck` multiselect,
  modeled on `ProcessSettingsModal.jsx`'s `GroupCheckboxSection`, plus a
  Node `CFormSelect` saved together in the same `Promise.all` - the
  user's explicit requirement that a device's group memberships and node
  assignment are edited from the same popup, not two).

Both per-row modals skip `ProcessSettingsModal`'s fetch-on-open dance
(`GroupCheckboxSection`'s mount-only effect with its own cancellation
guard) - `group_id`/`device_group_ids`/`node_id` already arrive on every
row from `GET /nodes`/`GET /devices` (see below), so there is nothing
left to fetch when a popup opens; a `useEffect` keyed on `[visible,
node|device]` just seeds local state from the already-loaded row,
`eslint-disable-next-line react-hooks/set-state-in-effect` per row like
`LibraryBrowser.jsx`'s precedent (section 33).

### API

- `routes/nodeGroups.ts` / `routes/deviceGroups.ts` - CRUD, copied
  structurally from `processGroups.ts`/`tabGroups.ts` respectively (see
  above for which).
- `routes/nodes.ts` - `GET /nodes`/`GET /nodes/:id` now `LEFT JOIN
  node_groups` for `group_name` (the list page needs it on every row, not
  fetched separately); new `PATCH /nodes/:id/group {groupId}`.
- `routes/devices.ts` - `GET /devices`/`GET /devices/:id` now join
  `nodes` for `node_name` (**fixes a pre-existing UI bug**: `DevicesList.
  jsx`'s Node column was rendering the raw `node_id` FK, not a name) and
  `array_agg` over `device_device_groups` for `device_group_ids`, one
  query rather than the per-row N+1 `withDeletable()`/`withProcessIds()`
  idiom used for admin group-list screens - this is the hot per-row list
  path, not an occasional Settings-tab fetch. New `GET`/`PUT
  /devices/:id/device-groups` (full-replace-in-transaction, exact shape
  of `processes.ts`'s `/tab-groups` endpoints) and `PATCH
  /devices/:id/node {nodeId}`.

### Verified live

Rebuilt (`make up-all`), migration `1690000000038` ran clean (`GET
/nodes`/`GET /devices` both returned successfully with the new joined
fields, no nodes registered in this instance so `[]`/populated-but-
nodeless respectively). Via `curl`: created a Node Group and a Device
Group, assigned a temporary directly-inserted test Node to the Node
Group, confirmed `DELETE /node-groups/:id` correctly 400s ("group is not
empty") while occupied and 204s once cleared - RESTRICT-then-precheck
behaving exactly like `process_groups`; assigned a real device
(`active-buzzer-01`) to a Device Group via `PUT .../device-groups` and
confirmed `DELETE /device-groups/:id` succeeds immediately even while
occupied (CASCADE, no precheck) - the two group shapes actually behaving
differently, not just differently coded. Test Node removed after.

Browser-verified end to end on both pages (real UI, not just API): the
page-level Config button opens `GroupsConfigModal`, added "Heating" (Node
Groups) and "Lighting" (Device Groups) through the actual add form; the
filter row's group dropdown correctly narrowed the Devices list to just
the one device in "Lighting" after assigning it via the per-row Settings
popup, and Reset Filters correctly cleared it back to both rows; the
Devices list's Node column showed `-` for an unassigned device instead of
a raw id, confirming the bug fix. Console clean throughout.

## 35. Filter row layout convention (left/right block split) + per-item rename

Two small, unrelated fixes requested together as a follow-up to section
34's Node/Device Groups work (AGENTS_TO_DO.md, 2026-08-01).

### Canonical filter row: left block vs. right block

Every filter row in this app (`ResetFiltersButton`, section 26) now
follows one template, made explicit here because it previously existed
only as convention-by-copying, not a documented rule - the very first
version of `NodesList.jsx`/`DevicesList.jsx`'s Config button broke it by
accident (placed first in the left block instead of the right one):

- **Left block**, pinned left (each filter its own `xs="auto"` `CCol`,
  filters in priority order - more consequential filters leftmost, the
  search box last/rightmost within this block, e.g.
  `ProcessesTable.jsx`'s group -> type -> status -> search).
- **Right block**, pinned right (a single non-`xs="auto"` `CCol
  className="d-flex justify-content-end gap-2"`, taking the row's
  remaining width and right-aligning its own contents) - a page's own
  extra buttons (Config, Reload...) in whatever order makes sense for
  that page, with `ResetFiltersButton` always the last element. The
  Logs tabs' `IconButton` (Reload) + `ResetFiltersButton` pairing
  (`DeviceLogsTab.jsx` etc.) already matched this exactly and is the
  reference implementation the fix below now also follows.

Applied to `NodesList.jsx`/`DevicesList.jsx`: the page-level Config
button moved out of the left block (where it was sitting before the
group dropdown) into the right block, immediately before
`ResetFiltersButton`, `gap-2` added to that `CCol`'s className to space
the two buttons apart.

### Per-item rename, in the same Config popup

`NodeSettingsModal.jsx`/`DeviceSettingsModal.jsx` (section 34's per-row
Settings/"Config" popups) each gained a Name text field at the top,
saved together with the existing group/node fields in the same
`Promise.all` - the user's own name for these popups throughout section
34's discussion was "Config попап", so a Name field belongs there rather
than as a separate rename control. New endpoints: `PATCH
/nodes/:id/name` and `PATCH /devices/:id/name`, each following the exact
409-on-unique-violation pattern every other named-entity rename in this
app already uses (`processGroups.ts` etc.) - both `nodes.name` and
`devices.name` are `UNIQUE`. Client-side empty-name validation happens
before the request fires (`trim()` + early return), matching
`NamedListManager`'s own guard.

### Verified live

Rebuilt (`make up-all`), `tsc`/`eslint` clean on both `apps/api` and
`apps/ui`. Browser-verified: Config button now sits at the right edge of
the filter row on both Nodes and Devices pages, immediately left of
Reset Filters, matching the Logs tabs' existing Reload+Reset placement;
opened a Settings popup, changed a device's Name, saved, confirmed the
new name appeared immediately in the table row and the modal's own
header re-rendered with it live.

## 36. System tick indicator (header, green pulse)

A small green circular dot in the Main Header, left of the Notification
icons - pulses once per `apps/orchestrator` tick, arriving live over the
Socket Server (AGENTS_TO_DO.md, 2026-08-01: "зелений круглий індикатор,
який блимає по тіках системи з Socket Server"). Purely cosmetic - "the
system is alive," nothing more - not a data channel and not read by any
other feature.

### Why a genuine new tick pulse, not a reused broadcast

The obvious cheap option was piggybacking `apps/api`'s existing process
public-state broadcast (section 24, `process.state.snapshot`, default
5s timer, occasionally sooner on urgent triggers) - zero new backend
code. Rejected: that broadcast's cadence is irregular by design (the
whole point of its urgent path) and 5s is a poor match for "tick" - this
codebase already has a well-established, precise meaning for that word
(`apps/orchestrator/src/tickInterval.ts`'s `TICK_INTERVAL_MS = 1000`,
the same tick Heartbeating Control counts skips against), so the
indicator should reflect *that* tick, not an unrelated timer that
happens to also be periodic.

### Wire path

`apps/orchestrator/src/server.ts`'s `tick()` - already running every
`TICK_INTERVAL_MS` - fires `apiClient.tick()` at its very top,
fire-and-forget (`void ... .catch(...)`, never awaited: a slow/failed
publish must not delay that tick's actual process runners). New
`apps/api/src/routes/systemTick.ts`: `POST /system/tick` does exactly
one thing - `redis.publish("system:tick", Date.now().toString())` - no
DB read, no cache key, no assembled payload, the cheapest possible
notify, same lightweight Redis Pub/Sub idiom `processBroadcast.ts`
already uses for `process:state:updated` (section 24) but without that
one's cache-key half, since a tick pulse carries no meaningful data of
its own beyond "one just happened."

`apps/messaging-gateway/src/server.ts` subscribes to `system:tick`
alongside its existing `process:state:updated` subscription (one
`subscriberRedis.on("message", ...)` handler now dispatches on
`channel`) and relays it straight through as a WS event -
`{routingKey: "system.tick", envelope: {domain: "tick", timestamp}}` -
the same synthetic-routing-key idiom `PROCESS_STATE_ROUTING_KEY`
already established, so a client's `topics=` pattern filtering already
works on it for free. No initial-snapshot entry on a fresh connection
(unlike process state) - a tick is transient, there is nothing
meaningful to hand a client before the next one fires a second later.

`apps/ui/src/api/useSystemTick.js` - a `useLiveProcess.js`-style hook,
`subscribeToLiveEvents` filtered to `routingKey === "system.tick"`,
returning a counter that increments once per tick (the counter's value
has no meaning of its own - it only exists to *change*).
`apps/ui/src/components/header/SystemTickIndicator.jsx` uses that
counter as the dot's own React `key`: changing a `key` unmounts and
remounts the element, which restarts its CSS animation from 0% every
time - deliberately *not* `NotificationCenter.jsx`'s `.wem-blink-ring`
approach (`animation: ... infinite`), which would keep blinking forever
even if ticks actually stopped arriving (WS disconnected, orchestrator
down) - this dot only ever pulses in direct response to a real tick,
and visibly stops if they do.

### The pulse itself

`apps/ui/src/scss/style.scss`'s `@keyframes system-tick-pulse` (100ms,
shortened 2026-08-09 from an initial 450ms - see AGENTS_TO_DO.md's
"НОДА КОНТРОЛЮ" thread, which picked this same pulse duration for its
firmware LED and found 450ms too long/laggy for a quick flash; 100ms
still registers at a glance and stays well clear of the next tick a
second later) - scale 1 -> 1.25 -> 1,
opacity 1 -> 1 -> 0.35, a `currentColor` glow (`box-shadow`) that
blooms then vanishes. `color: var(--cui-success)` on the base
`.system-tick-dot` (not a hardcoded hex) so both the fill and the glow
track CoreUI's own success color across light/dark mode, matching how
`NotificationCenter.jsx` already leans on Bootstrap's `bg-{color}`
utilities rather than fixed colors. Idle state (between pulses) sits at
the same 0.35 opacity the animation's own `100%` frame ends on - no
`animation-fill-mode` needed, the two already agree.

### Verified live

Rebuilt (`make up-all`), `tsc` clean on `apps/api`/`apps/orchestrator`/
`apps/messaging-gateway`, `eslint` clean on `apps/ui`. Confirmed the
orchestrator is actually calling `POST /system/tick` once a second (API
request logs, one `system/tick` line ~1000ms apart, indefinitely, no
errors). Connected a raw WebSocket client directly to the messaging-
gateway container (bypassing the UI, bypassing nginx) and captured five
consecutive `system.tick` events over a 5s window, each ~1000ms apart,
exact envelope shape `{domain: "tick", timestamp}` as designed - the
whole Redis-Pub/Sub-relay chain working end to end, not just the two
ends independently. Browser-verified: the dot renders in the header, in
the correct position (left of the Notification bells); its accessible-
tree reference goes stale roughly once a second on its own (confirming
the element is genuinely remounting on each tick, not just visually
pulsing via a CSS class toggle); console clean after a hard reload (one
stale-chunk fetch error immediately following the rebuild, gone on a
second reload - a normal artifact of swapping a running dev bundle
mid-session, unrelated to this change).

## 37. Logs page redesign: Commands widened to processes, per-row actor identity, Messages rename

Triggered by a real production symptom (AGENTS_TO_DO.md, 2026-08-01): a
running project's Commands log had grown to 41k+ rows, almost all
identical `auto`/`false` repeats for the same device. Root cause,
diagnosed before any redesign work started: `PUT /devices/:id/auto` (the
orchestrator-driven write path) called `logCommand()` unconditionally on
*every* tick, even when the value hadn't changed - a control-loop
process re-asserts its computed output every cycle by design (so a
device that drifted independently still gets corrected next tick), not
just on change, and every one of those routine reassertions was being
logged as if it were a new command. **Fixed first, independently of the
redesign below**: `routes/devices.ts`'s `/auto` handler now reads the
device's current `valueAuto` via `dualDevicesModel.getState()` before
writing, and only calls `logCommand()` when it actually differs - the
reassertion write/publish itself still happens every tick regardless,
only the audit-log entry is suppressed. Mirrors a precedent already set
once for `log_device`: `dualDevicesModel.ts`'s `publishReading()`
comment already documents the 2026-07-27 refactor dropping this exact
"log every tick" behavior for sensor readings; this closes the same gap
for commands.

Investigating that bug surfaced a second, larger gap: the Commands tab
only ever covered device writes - a process's ON/OFF switch and its
config/parameter changes were (and always had been) completely
unlogged, and no row anywhere said *who* issued a command; `source` was
always the literal string `"api"`, useless for that purpose. The user's
own request scoped a full three-tab redesign:

### Commands tab - now covers processes too, with per-row actor identity

`log_command` (migration `1690000000039`) gains `process_id` (nullable
FK `processes`, mirrors `device_id`'s own nullable/`ON DELETE SET NULL`
shape - deliberately no "at least one of device_id/process_id" CHECK,
since that would break the exact reason `device_id` is nullable in the
first place: a later delete of the referenced row must be free to null
the column out without invalidating an already-written log row),
`actor_type` (`'user' | 'orchestrator'`, NOT NULL, backfilled from
`action` - `auto` was always orchestrator-only, the other three were
always UI-only, so this is an exact backfill, not a guess), and
`actor_user_id` (nullable FK `users` - null for `actor_type =
'orchestrator'`, since the orchestrator has no user account and never
will; it's not a login-capable actor, just an unauthenticated internal
caller). `action`'s CHECK widens to add `'on'`, `'off'`, `'config'`.

**The routes that create these rows previously had no way to know who
was calling them** - `routes/devices.ts`'s write/simulate/release and
`routes/processes.ts`'s action/config routes were all deliberately
unauthenticated (`auth.ts`'s own comment: "a separate, not-yet-started
task"). Confirmed with the user before doing this: since the whole UI
is already behind `AuthGate` (section 13) and the session cookie
already rides every same-origin fetch automatically
(`apps/ui/src/api/client.js`'s own comment on this), adding `{
preHandler: requireAuth }` to exactly these five routes doesn't change
normal UI behavior at all - it only means a direct, cookie-less API
call (curl/Postman) now needs a real login first. `PUT /devices/:id/
auto` deliberately stays unauthenticated - it's orchestrator-only, and
the orchestrator has no credentials to send; its `logCommand()` call
just hardcodes `actorType: "orchestrator"`.

- `POST /processes/:id/action` (ON/OFF) now logs `{processId, action:
  action === "ON" ? "on" : "off", actorType: "user", actorUserId:
  request.user.sub}` right before applying the change - no `value`
  (same "nothing meaningful to log" reasoning `release` already had).
- `PATCH /processes/:id/config` now logs `{processId, action: "config",
  value: request.body, ...}` - `value` is the partial patch actually
  sent, not the whole resulting config, matching "value is what was
  written" everywhere else in this table.

`commandLog.ts`'s `listCommandLogs()` now `LEFT JOIN`s both `devices`
and `processes` (search matches whichever one a row targets) and
`users` (for `actor_user`), plus new `actorType`/`actorUserId` filter
params. New non-admin-gated `GET /users/directory` (`routes/users.ts`,
a separate exported function outside `userRoutes`' `requireAdmin`
preHandler hook) - the existing `GET /users` is fully admin-gated
(roles/password management), but the Commands tab's actor filter needs
a minimal id/username/display_name/avatar_path listing for *any*
logged-in user, not just admins; same unauthenticated-read precedent
`log_messages`'s `hidden_by_user` join already established for exposing
these same fields.

UI (`CommandLogsTab.jsx`): new Actor filter dropdown (All users /
Orchestrator / each real user) and an Actor column replacing the old,
always-`"api"` Source column - a `CAvatar` (photo or initials, exact
same pattern `ProcessMessageLogsTab.jsx`'s `hidden_by_user` rendering
already used) for a human actor, or a dark `CAvatar` wrapping the same
`cilSettings` icon this app already uses for orchestration/Processes
(`_nav.jsx`) for the orchestrator - deliberately reusing that icon's
existing meaning rather than introducing a second "system" glyph. A
`user`-typed row with no `actor_user` (a legacy row from before this
migration - the backfill only knew "was a human", never who) renders a
generic `?` avatar titled "Unknown user". Device column renamed
"Target" (shows whichever of device/process name applies - a row
targets exactly one), and `formatValue()` now JSON-stringifies object
values (the `config` action's diff) instead of `String()`-ing them into
`"[object Object]"`.

### Devices tab

Unchanged, per explicit instruction.

### Messages tab (renamed from "Processes")

The existing `ProcessMessageLogsTab.jsx` (WEM type filter, process
filter, text search, date range) already matched the requested spec
exactly - no code changes, `LogsList.jsx`'s `TAB_DEFS` label is now
"Messages".

### Verified live

Root-cause fix verified first, in isolation: watched `GET /logs/
commands`'s total command count stay frozen across a 5-second window
for a device stuck at a constant `false` (previously one new row every
single second, confirmed via the exact same 41k+-row project's live
data). Auth enforcement: an unauthenticated `curl` to `PUT .../simulate`
and `POST .../action` both now 401 (`{"error":"unauthorized"}`); logged
in via `POST /auth/login`, the same two calls (plus a config PATCH)
succeed and each produced exactly one `log_command` row with the
correct `actor_user` (id/display_name/username/avatar_path all
resolved), `process_name` resolved for the process rows, and `value`
holding the right shape (`null` for on/off, the partial patch object
for config). Filtering verified via `curl`: `actorType=orchestrator`
returns only the `auto` rows with `actor_user: null`; `actorType=user`/
`actorUserId=1` both correctly scope to the logged-in admin's own
rows; `search=Zummer` matches on `process_name` (previously only
`device_name` was searched). Browser-verified end to end: Actor column
shows the admin's avatar photo on user rows and the dark gear-icon
badge on orchestrator rows; the Actor filter dropdown lists "All users
/ Orchestrator / Administrator / System"; selecting "Orchestrator"
correctly narrows the table to only `auto` rows and shows the Reset
Filters button, which correctly restores the full list on click; the
Messages tab shows its renamed label. Console clean (one stale-chunk
fetch error from the exact rebuild moment, gone on a second reload -
the same benign artifact section 36 already documented). `tsc`/`eslint`
clean on `apps/api` and `apps/ui`.

## 38. Logs/Commands follow-ups: system-user actor, column order, Actions alignment, Notifications default tab

Four small fixes (AGENTS_TO_DO.md, 2026-08-01), on top of section 37.

### The orchestrator IS the "system" user - no separate actor type

Section 37's synthetic `actor_type: 'orchestrator'` turned out to
duplicate a concept that already existed: `routes/users.ts`'s "system"
user is a protected, non-deletable service account seeded specifically
for this. Migration `1690000000040` backfills every existing
`actor_type = 'orchestrator'` row's `actor_user_id` to the real "system"
user's id, then drops `actor_type` and its CHECK entirely -
`CommandLogEntry.actorUserId` is now always required, never optional,
and there is no more `CommandActorType` in the type system at all. New
`commandLog.getSystemActorUserId()` - looked up once by username
(`'system'`) and cached in memory forever after the first successful
call (only caches on success, so a lookup failure at boot doesn't wedge
every later call into repeating the same error) - `routes/devices.ts`'s
`/auto` handler calls it instead of hardcoding an actor type. Net
effect: the "system" user now just IS the orchestrator's identity
everywhere in this table, rendered with its own real avatar in the
Commands tab exactly like any human actor - no more special-cased gear
icon, no more separate "Orchestrator" entry in the actor filter
dropdown (`GET /users/directory` already returns "system" like any
other active user, so it appears there for free). Since migration 094
(2026-10-27) the account is `orchestrator` ("Orchestrator", the role
`system` - the internal services' role; the simulator and the AI agent hold
it too); `getSystemActorUserId()` looks up `'orchestrator'`.

### Actor column moved first

`CommandLogsTab.jsx`'s column order is now Actor / Time / Target /
Action / Value - who did it reads more usefully at a glance than the
timestamp.

### Actions column: always right-aligned (new default table convention)

Adopted as a standing rule for every table in this app, not just this
one instance: **a table's rightmost "Actions" column - header cell and
every data cell - is right-aligned** (`className="text-end"` on the
`CTableHeaderCell`/`CTableDataCell`; a cell with multiple buttons also
wraps them in `<div className="d-flex justify-content-end align-items-
center gap-1">` inside the cell, not just the cell class alone). No new
SCSS class was added for this - Bootstrap's own `text-end` utility
(already CoreUI's own convention, see `ProcessesTable.jsx`'s pre-
existing Actions column, which already did exactly this) fully covers
it; introducing a bespoke class would only duplicate what the utility
class already does. Applied now to `NodesList.jsx`/`DevicesList.jsx`
(both previously left-aligned, unlike `ProcessesTable.jsx`) - any new
table's Actions column should follow this from the start rather than
needing a follow-up fix like this one.

### Notification center popup: smarter default tab

`NotificationCenterModal.jsx` always opened on "New" regardless of
whether something more urgent was already active. Now: "Active" if
it's visible for the selected type (not `message` - a one-shot message
never has an "active" concept) and currently non-empty, "All" otherwise
- "New" is still manually selectable, just never the auto-picked
default. Implemented as a `useEffect` keyed only on `type` (opening the
modal or switching type inside it), deliberately *not* on `activeItems`
- this decides where to land when the type selection changes, not
continuously yank the user back to "Active" every time a new alarm
arrives while they're reading a different tab. This component never
unmounts (only its rich content toggles on `type` being non-null), so
`useState('new')`'s initial value can't provide a fresh default on
every open by itself - an effect reacting to `type` is the only way.

**Bug found and fixed during live verification, not present before this
change**: switching straight to "Active" (now possible from a
background effect, not only a user's own tab click) could leave the
New/All tab's REST-fetch effect's `loading` flag stuck `true` forever -
that effect's own cancellation guard (`if (cancelled) return` in its
`.then`/`.finally`) correctly skips a stale response's state updates,
but its early-return branch for `effectiveTab === 'active'` never reset
`loading` itself either, and Active's own view never fetches at all to
ever clear it. Reproduced live: opening the Errors bell while an error
was genuinely active landed correctly on "Active" but showed an
infinite spinner over an otherwise-already-rendered-empty view. Fixed
by having that early-return branch explicitly `setLoading(false)`
before returning.

### Verified live

Migration backfill confirmed via `curl`: pre-existing `auto` rows (the
same ones from section 37's verification) now show `actor_user: {id:
2, username: "system", ...}` instead of the old `actor_type:
"orchestrator"` shape; a fresh process ON/OFF toggle still attributes
to the logged-in admin correctly; no `"system user not found"` errors
in API logs across a rebuild. `GET /users/directory` returns exactly
`admin`/`system`, confirming no synthetic third entry. Browser-verified:
Commands tab's actor filter dropdown lists only "All users /
Administrator / System" (no "Orchestrator"); orchestrator-driven rows
show the system user's own avatar image, not an icon; Actor is the
leftmost column. Forced a genuine active error (`PUT .../heartbeat-
test-failure {simulate:true}`) and confirmed the Errors bell opens
directly on "Active" with real content and no stuck spinner (both
before *and* after the loading-flag fix - the bug was caught precisely
by this live check, not by code review); confirmed the empty case
separately (Warnings bell with nothing currently active correctly
opens on "All", tested twice under two different type selections).
Reverted the forced test failure afterward. Console clean, `tsc`/
`eslint` clean on `apps/api` and `apps/ui`.

## 39. Persisted page state rolled out to Nodes, Devices, Live Events, Logs, Users

Section 17's `usePersistedState`/`utils/cookies.js` mechanism had
exactly one adopter since it was built (`ProcessesList.jsx`) - its own
doc comment invited "the next page that wants either adopts the hook/
component directly." This is that adoption (AGENTS_TO_DO.md,
2026-08-01), across five pages at once, in the two shapes the section
already described:

- **Flat variant** (no tabs) - `NodesList.jsx`, `DevicesList.jsx`,
  `UsersList.jsx`, `LiveEvents.jsx`. Each gets its own `PERSISTED_
  DEFAULTS` (flat `{ filterA, filterB, ..., pageSize }`) and cookie name
  (`rasbora.nodesPage`, `.devicesPage`, `.usersPage`,
  `.liveEventsPage`) - AGENTS.md's own section 17 flat example was
  historical/unused until now; these are its first real instances.
  `search` stays wired through a local, unpersisted `searchResetToken`
  exactly as before (a remount trigger for `TableSearchInput`, not
  meaningful state). `LiveEvents.jsx`'s `limit` (buffer size) persists
  too even though it's deliberately excluded from that page's own
  `hasActiveFilters`/`resetFilters` (it changes what's buffered, not
  just what's shown) - same preference role `pageSize` plays everywhere
  else; its `limitRef` (read by the WS subscription effect so changing
  the limit doesn't require resubscribing) now seeds from the restored
  value, not the module constant, so a restored preference applies from
  the very first live event after a reload, not only after the next
  manual change.
- **Tabbed variant** - `LogsList.jsx` (Commands/Devices/Messages).
  Structurally different from `ProcessesList.jsx`'s own tabbed
  registration in one way worth calling out: `ProcessesList.jsx`'s three
  listing tabs all share one `DEFAULT_TAB_STATE` shape (every tab has a
  search/group/type/status filter). Logs' three tabs do NOT - Commands
  has device/action/actor/date-range, Devices has just device/date-
  range, Messages has type/process/date-range - so `LogsList.jsx` keyed
  `TAB_DEFAULTS` by tab key instead of one shared shape, and each tab's
  own `tabState(key)` fallback (`{ ...TAB_DEFAULTS[key], ...pageState.
  perTab[key] }`) resolves against its own key's shape, not a single
  common one. This forced a real structural change the flat pages
  didn't need: `CommandLogsTab.jsx`/`DeviceLogsTab.jsx`/
  `ProcessMessageLogsTab.jsx` previously owned their filter/pageSize
  state locally (`useState` inside the tab component itself) - state
  that must live in the *parent* to be persisted across a tab switch
  (each tab component genuinely unmounts when its tab isn't active, per
  section 29's own design). All three were converted to fully controlled
  components - every filter value plus its `onXChange` setter is now a
  prop, spread down from `LogsList.jsx`'s `{...tabState(key)}` plus the
  matching callbacks, the same one-prop-per-field convention
  `ProcessesTable.jsx` already established rather than a bundled
  `filters`/`onFilterChange` object.

`hooks/useServerPaginatedList.js` (the Logs tabs' server-pagination
hook, distinct from client-side `usePagination`) gained the same
`onPageSizeChange` callback `usePagination` already had - it previously
owned `pageSize` with no way to notify a caller when `setPageSize` ran,
which the flat pages' pattern already depended on. Small, backward-
compatible addition (an optional param, ignored if omitted).

### Verified live

For each of the five pages: set a filter/search/tab/page-size value in
the browser, confirmed via a genuine hard reload (not a soft re-render)
that the value survived - `NodesList`/`DevicesList` (search term),
`UsersList` (search term), `LiveEvents` (buffer size dropdown + search,
confirmed the restored buffer size took effect immediately on the very
first post-reload live event, not just visually in the dropdown),
`LogsList` (switched to the Devices tab, set its search filter,
reloaded - both the active tab selection AND that tab's own filter
survived; switched back to Commands and confirmed its filters were
untouched, proving per-tab isolation - Reset Filters on one tab doesn't
touch another tab's persisted slice). Console clean throughout (one
stale-chunk fetch error from the exact rebuild moment on the Logs page,
gone on a second reload - the same benign artifact sections 36/37
already documented, unrelated to this change). `eslint` clean across
the entire `apps/ui/src` tree, not just the touched files.

## 40. Notification center default tab: correction (empty case is "New", not "All")

Same-day correction to section 38's own fix (AGENTS_TO_DO.md, 2026-08-01
- the user's own words: "Я помилився в завданні... Якщо є активні
повідомлення - відкриваємо табу Active. Якщо немає - то 'New' (не
'All')"). The logic itself was already right - "Active" when it's
visible for the selected type and non-empty - only the fallback was
wrong: section 38 shipped `'all'` as the empty-case default; it should
be `'new'`. One-line fix in `NotificationCenterModal.jsx`'s tab-
selecting effect (`setTab(activeVisible && activeItems.length > 0 ?
'active' : 'new')`), doc comment updated to match. "All" remains
manually selectable, exactly as "New" already was under the old
(wrong) default.

Verified live: with no active warnings, opening the Warnings bell now
lands on "New" (previously landed on "All" per section 38's mistaken
spec). Console clean, `eslint` clean.

## 41. NamedListManager's "Add Group" button wrapping to two lines

Found via `git status` - an uncommitted, ineffective fix attempt already
sat in the working tree (`className="text-nowrap"` passed to
`<NamedListManager>`/`<GroupsConfigModal>` call sites in
`SettingsTab.jsx`, `NodesList.jsx`, `DevicesList.jsx`). Neither component
destructures or forwards a `className` prop at all, so that prop was a
silent no-op everywhere it was added - React drops an unknown prop
passed to a custom component, no error, no effect. The actual bug: the
"Add Group" submit button sits in a `<CForm className="d-flex gap-2">`
next to a `CFormInput` - in a narrow enough container (a modal body is
the tightest case, `GroupsConfigModal.jsx`), the flex layout can squeeze
the button below its label's natural width, and a plain `<button>`'s
default `white-space: normal` lets "Add Group" wrap onto two lines,
doubling the button's own height against every sibling `size="sm"`
control in the same row.

Fixed at the actual source instead of the call sites: `text-nowrap`
added directly to the button inside `NamedListManager.jsx` itself - the
one place every consumer (`SettingsTab.jsx`'s three group lists,
`GroupsConfigModal.jsx`'s Node/Device Groups) shares, so no per-call-site
prop is needed at all. The three dead `className="text-nowrap"` props
removed from the call sites as part of this fix - restored those three
files to their prior committed content exactly (confirmed via `git
diff` showing zero changes left in them).

Verified live: rebuilt (`make up-all`), opened the Node Groups popup
(the narrowest/most reproduction-prone context) - "Add Group" renders
on one line, button height matches the adjacent input field. `eslint`
clean, console clean.

## 42. Message Levels redesign: beep count + repeat seconds + shared signal timing profile

Section 22's original Message Levels design only had `mode` (off/
constant/shortBeep/longBeep) and `period_deciseconds` (repeat cadence,
tenths of a second); the beep's own on-duration was a hardcoded pair of
constants in `activeBuzzer.ts` (`SHORT_BEEP_ON_DECISECONDS = 2`,
`LONG_BEEP_ON_DECISECONDS = 8`, section 27) - "invented defaults since
no real hardware/spec existed yet". This section replaces that with a
richer, fully admin-configurable model:

**Schema** (`message_levels`, migration
`1690000000041_add-beep-count-and-repeat-seconds-to-message-levels.ts`):
`period_deciseconds` renamed to `repeat_seconds` (`numeric(6,2)`, was
integer tenths-of-a-second) and a new nullable `beep_count` column
(1-4, `CHECK (beep_count IS NULL OR beep_count BETWEEN 1 AND 4)`) -
null for `off`/`constant`, required for `shortBeep`/`longBeep`. New
singleton table `message_signal_timing` (migration
`1690000000042_create-message-signal-timing-table.ts`, `id` pinned to
1 via `CHECK (id = 1)`) holds the beep-length/pause profile that used
to be `activeBuzzer.ts`'s hardcoded constants: `short_beep_seconds`,
`short_beep_pause_seconds`, `long_beep_seconds`,
`long_beep_pause_seconds` - one shared profile for the whole system,
not per level (confirmed with the user - the per-level choice is which
pattern plays and how many beeps, not how long any individual beep
lasts). Defaults (0.20/0.20/0.80/0.40s) preserve the old hardcoded
on-durations exactly, so nothing already configured changes sound the
moment the migration runs.

Postgres returns `numeric` columns as strings by default (`pg`'s own
precision-safety default) - these two migrations are the first
`numeric` columns in this schema, so `apps/api/src/db.ts` now registers
`types.setTypeParser(1700, parseFloat)` globally so every consumer
(`alarmPolicy.ts`, `activeBuzzer.ts`, `apps/ui`'s number inputs) gets a
real JS number, not a numeric string.

**Semantics** (confirmed with the user via `AskUserQuestion` before
implementing): `repeat_seconds = 0` means "play the burst once when the
alarm activates, then stay silent until the condition clears and
re-triggers" (edge-triggered) - not "repeat with no gap", which is what
`period_deciseconds = 0` used to mean under the old model. `> 0` means
the whole burst (all `beep_count` beeps) replays after that many
seconds, for as long as the condition stays active.

**Routes**: `routes/messageLevels.ts`'s PATCH body is now `{ mode,
beepCount, repeatSeconds }` - server nulls `beepCount` itself for
off/constant rather than trusting whatever the client sent, same
"server owns the not-applicable case" convention as heartbeat/data-
logger thresholds' own `level: null`. New `routes/
messageSignalTiming.ts`: `GET`/`PATCH /message-signal-timing`,
singleton row, partial-update PATCH (any subset of the four fields).

**`alarmPolicy.ts`/`activeBuzzer.ts`** (orchestrator): `AlarmPlan` now
carries `beepCount`/`repeatSeconds` instead of `periodDeciseconds`
(absent entirely for `constant`, which still needs no burst state at
all - held on directly, unchanged from before). `activeBuzzer.ts`
replaced its single `setInterval`-based pulse with a burst engine: a
`setTimeout` chain plays `beepCount` beeps (on for the style's
`_seconds`, off for the style's `_pause_seconds` between beeps, no
trailing pause after the last one), then either reschedules itself
after `repeatSeconds` (> 0) or stops and leaves `bursts` empty (=== 0).
Edge detection uses two maps: `bursts` (the live `setTimeout` handle,
keyed by process id) and `lastSignature` (the signature - mode +
beepCount + repeatSeconds + the four timing values - of the last burst
*started*, kept even after a one-shot burst finishes). Without the
second map, a finished one-shot burst would look identical to "never
started" on the next tick (its `bursts` entry is gone once done) and
would incorrectly replay every tick for as long as the condition
stayed active. A tick only starts a new burst when the signature
actually changes; an unchanged signature is left alone whether it's
still mid-burst, mid-repeat-wait, or already finished playing once.

**UI**: new shared helper `apps/ui/src/utils/messageLevel.js` -
`SELECTOR_OPTIONS` (the 10-entry combined off/constant/1-4 short
beeps/1-4 long beeps list, replacing the old separate mode dropdown +
period field), `encodeSelectorValue`/`decodeSelectorValue` (mode +
beepCount <-> one dropdown value), and `formatMessageLevel({ type,
mode, beepCount, repeatSeconds })` -> e.g. `"Warning 3 short beeps
(repeatable)"` / `"Error - Constant"` / `"Warning - Off"` (`once` when
`repeatSeconds` is 0, `repeatable` otherwise - the exact two words the
user specified). `MessageLevelsForm.jsx` rewritten around the combined
selector plus a seconds-format repeat input (disabled for off/
constant, same as the old period field) and a live preview column
using the new helper. New `MessageSignalTimingForm.jsx` (four seconds
inputs, commit-on-blur, same pattern as the repeat field) rendered to
the right of Message Levels via a new two-column `CRow` in
`SettingsTab.jsx` - Message Levels owns *which* pattern plays,
Message Signal Timing (right) owns how long a beep/pause lasts.

Per the user's own explicit ask, the helper is also used outside
Settings: `HeartbeatEditModal.jsx` and `DataLoggerEditModal.jsx`'s
"Level 1-4" pickers (previously bare `"Level N"`, no indication of
what picking it would actually sound like) now fetch `message-levels`
on mount and render `"Level N - {formatMessageLevel(...)}"` - e.g.
`"Level 2 - Warning 3 short beeps (repeatable)"` - falling back to the
bare label while `messageLevels` hasn't loaded yet or a row is
missing.

Verified live: rebuilt (`make up-all`), migrations ran clean, `numeric`
columns confirmed returned as real JSON numbers (not strings) via
direct `curl`. Configured warning/1 to "3 short beeps, repeat 2s" and
error/1 to "2 long beeps, repeat 3s" via the API, then polled
`/devices/3` (the Buzzer device) at 150ms resolution while the
`heartbeat-control-test` process's `simulate: true` switch drove a real
warning-then-error condition through `Heartbeating Control` - observed
the exact expected on/off timing for both patterns, and confirmed
error's `longBeep` correctly took priority over warning's `shortBeep`
(section 27's existing priority rule, unaffected by this redesign).
Separately confirmed the `repeatSeconds = 0` "once" semantics: switched
error/1 to `repeatSeconds: 0` while the condition was still active -
the burst played exactly once and then stayed silent for the remainder
of the (still-active) condition, no orchestrator errors. In the
browser: combined selector shows all 10 options correctly, live
preview text updates immediately on selection/typing before commit,
`HeartbeatEditModal`'s Level dropdown correctly shows the enriched
"Level N - ..." labels reflecting live Message Levels config, console
clean, `eslint`/`tsc --noEmit` clean on both `apps/api` and
`apps/orchestrator`, `alarmPolicy.test.ts`'s 7 tests updated for the
new shape and passing. Test config reset back to the original all-`off`
baseline afterward.

## 43. Target-project README: fix Rasbora link broken on GitHub (local path reused as a public URL)

`templates/target-project/README.md`'s "built on Rasbora" link and
its `docs/CREATING_A_TARGET_PROJECT.md` reference both reused
`RASBORA_SOURCE_PATH` - a genuine local filesystem path
(`scripts/new-project.sh`: `realpath --relative-to="$TARGET_DIR"
"$RASBORA_DIR"`, correctly needed for `.env`'s docker-compose build
context and the Makefile's version-drift check). Reused as a markdown
link target it breaks on GitHub in a non-obvious way: a target project
lives in its own separate repo, so a relative link like `../rasbora`
resolves against *that repo's own* blob URL - GitHub reads
`.../rasbora-aquarium/blob/main/README.md` + `../rasbora` as
`.../rasbora-aquarium/blob/rasbora`, i.e. "rasbora" gets
interpreted as a *branch name inside the aquarium repo*, not a path to
a different one. User caught this by the resulting broken URL showing
up in the rendered README.

Fixed by introducing a second, separate placeholder,
`RASBORA_REPO_URL` - a real cross-repo URL, derived from this
checkout's own `origin` remote (`git remote get-url origin`, SSH form
rewritten to `https://`, `.git` suffix stripped; falls back to the
known public URL if there is no `origin`, e.g. a from-scratch tarball
checkout) - substituted alongside `RASBORA_SOURCE_PATH`, which is
untouched everywhere else (docker-compose, `.env.example`, Makefile
version check - all still need the real local path). The doc-link line
now shows both: a `github.com/.../blob/main/...` link that works from
anywhere, plus the local path in parens for whoever's on the machine
that generated the project.

Same fix applied by hand to the two already-generated target projects
(`rasbora-aquarium/README.md`, `rasbora-smart-home/README.md`) -
their `RASBORA_SOURCE_PATH`-derived `../rasbora` links replaced
with the same `https://github.com/anatolii-semochko/rasbora`
URL; regenerating them via `make new-project` wasn't an option (would
discard real project state).

Verified live: ran `scripts/new-project.sh` against a scratch target
directory, confirmed the generated `README.md` carries the correct
`https://github.com/anatolii-semochko/rasbora` link and the
`.../blob/main/docs/CREATING_A_TARGET_PROJECT.md` doc link, `sh -n`
clean, scratch directory removed afterward.

## 44. Elementary components library: first real category tree, icons, 4 new lightweight devices

Starter package toward the user's own wider goal ("пакет базових
пристроїв" - button/switch/encoder, sensors, actuators, indicator
LEDs/buzzers) - section 33's Library Catalog sync (`category.json` /
`library.json` / optional `icon.svg` per folder) already supported
nested categories in full, just unused until now (only the
`_synctest` fixture had ever exercised it).

**Category tree** - four new `devices/standalone/{input,sensor,
actuator,indicator}/category.json` folders (`{name, description}`,
matching `CategoryDescriptor`), populated by:

**Recategorizing all 6 existing devices** into them (`git mv`, content
untouched): `switch` -> `input/`, `temperature` -> `sensor/`,
`active-buzzer` -> `indicator/`, `light-regulator`/`heater`/`cooler`
-> `actuator/`. Real blast radius turned out wider than "just move
folders": `apps/ui/src/builtinDeviceTypes.js` has *static* imports
keyed to the old paths for `light-regulator`'s and `active-buzzer`'s
UI control/simulator components (`import ... from 'devices/standalone/
light-regulator/ui/control/...'`) - missing this would have broken
the UI build silently until someone opened a Devices page. Updated in
lockstep. Also swept every doc/comment "source of truth is
`devices/standalone/<old-path>`" pointer across `AGENTS.md`,
`README.md`, `docs/DEVELOPMENT_LOG.md`, two migrations, three
`apps/device-service/res/` YAML files, and the moved `active-buzzer`
device's own self-referencing `docs/README.md` - none of these break
anything if left stale, but a wrong "source of truth" pointer is
exactly the kind of thing that costs someone real time later.

**Icons** - schematic/IEC-style line-art SVGs (`#495057` stroke,
`stroke-width 3`, 64x64 viewBox, no `currentColor` - `LibraryBrowser.
jsx`'s `RowIcon` renders via a plain `<img src>`, which doesn't
inherit page CSS, so the color has to be baked into the file). Style
sample (switch + LED) shown to the user as a published Artifact before
producing the rest, per their own explicit ask ("хотів би для них
іконку - схемотехнічне зображення") - approved with no changes. One
`icon.svg` per device, all hand-drawn to read at both the actual
24px Library-table thumbnail size and enlarged: switch (open-contact
break + terminal dots), LED (diode wedge + cathode bar + emission
arrows), thermometer (capsule + bulb + tick marks), speaker+arcs
(active-buzzer), rheostat (light-regulator - resistor box + diagonal
arrow), zigzag resistor + heat waves (heater), snowflake (cooler),
momentary pushbutton (terminal dots + open bar + push arrow), sine
wave (analog), coil + switch contact (relay).

**4 new lightweight devices** - `input/button`, `sensor/analog`,
`actuator/relay`, `indicator/led`. Deliberately NOT the full 8-file
device-kind shape `switch/` etc. use (`contract.schema.ts`,
`edgex-device-profile.yaml`, `config/default-state.yaml`,
`safety.yaml`, `tests/README.md`) - confirmed with the user
("робимо мінімум... розширимо, коли будемо точно знати, чого
бракує"): none of these have real hardware yet, so building the full
machinery now would be ~8 files x 20 devices of pure boilerplate for
things nothing reads. Each gets just `library.json` (`{id, name,
description}`) + `icon.svg` + a short `docs/README.md` stub with a
`## Status` section explicitly marking it catalog-only and pointing at
`switch/` as the shape to graduate into once it has a real node/
process. `led` deliberately stays single-color - the original request
listed `led R`/`G`/`B`/`RGB` separately, but three copies of one
device with no real multi-channel contract isn't worth it yet; noted
in the doc as a deferred decision, not forgotten.

Device-detail drill-down (model, docs, links, images beyond the small
icon) explicitly deferred - the user hasn't decided the shape of that
yet either ("ще не визначився з стилем і деталями... розширимо, коли
будемо точно знати").

Verified live: rebuilt the `api` image (`devices/` is baked in at
build time, no bind mount), `POST /library/sync` -> `{categories: 4,
items: 11}` (10 devices + the pre-existing `example-thermal-node`),
confirmed every icon path resolves (`GET /library-assets/library/
standalone/<category>/<device>/icon.svg` -> 200) and renders correctly
in all four categories in the browser at real thumbnail size, `light-
regulator-01`'s device detail page still renders its control (the
moved-import risk), console clean throughout.

## 45. Alarm Annunciator - operator panel node/process, second sound-output consumer

An operator panel: 16 LED indicators (8 red/error + 8 yellow/warning,
one pair per Message Group "slot") plus its own buzzer, so an operator
can see which Message Groups have active warnings/errors at a glance,
without the UI. Confirmed with the user before building (plain-text
questions, not `AskUserQuestion` - its UI was hard to work with mid-
session): severity level does **not** change an LED's own behavior -
red/yellow are plain present/absent per group, all active groups lit
simultaneously; the buzzer alone reflects the fleet-wide highest
active level (unchanged Active Zummer policy). Test buttons are
**momentary and UI-only** - no physical Button device backs them; the
real panel hardware is only the 16 LEDs + buzzer. A bound-less slot's
Test button is disabled (explicit user follow-up, easy to miss:
"кнопки, які не прив'язані до групи - disabled").

**Library**: `devices/nodes/alarm-annunciator/` (`supports: [led,
active-buzzer]`, `bus.type: null` - virtual only, same as every other
node type today). `indicator/led` graduated from its catalog-only
entry (section 44) to the full 8-file device-kind shape - first real
consumer.

**Seed** (`1690000000043_seed-alarm-annunciator.ts`, one migration, ~50
lines of "array + loop" reusing `1690000000031_seed-example-thermal-
node.ts`'s own shape): 1 node row, 17 device rows (`annunciator-
error-1..8`, `annunciator-warning-1..8` - type `led`; `annunciator-
buzzer-01` - type `active-buzzer`, reuses the existing EdgeX profile,
no new one needed), 1 process row (`kind: 'alarm-annunciator'`,
`device_id` = the buzzer). `heartbeat_control`/`data_logger_control`
are explicitly set to the same rich defaults the 2026-08-01 backfill
migrations gave every already-existing row at the time - the bare
column-level default (`{}`) breaks any code path that reads
`.warning.level` unconditionally, which several already do.

**Config shape** (`processes.config`, generic `PATCH /processes/:id/
config` - no new route, same endpoint every other kind's settings
already use): `slots: [{redDeviceId, yellowDeviceId, messageGroupId}]`
x8 (device ids fixed at seed time, `messageGroupId` admin-editable via
a new `AnnunciatorEditModal.jsx`, matching `HeartbeatEditModal.jsx`'s
own "Edit" idiom) plus `testLevel`/`testSlotIndex` - the process
panel's own momentary test-button state, written through this same
route on mousedown/mouseup rather than a dedicated endpoint (a human
clicking, not a hot loop).

**Message Groups: first real reader.** Before this, `process_message_
groups` was pure inert metadata - nothing computed "does this group
have an active error/warning" (confirmed by research: the existing
buzzer/Active Zummer derives its alarm condition fleet-wide from every
process's `critical`/`warning`, never scoped by group). New route `GET
/message-groups/active-state` (`routes/messageGroups.ts`) does the
aggregation: for each group, does any member process (`process_
message_groups`) currently have `critical`/`warning` true (Redis, via
`processRegistry`). Same simplification the buzzer already makes: a
process's critical/warning flag carries no WEM level of its own, so a
real active flag always reads as level 1 - nothing produces a real
level 2-4 today. A held test button additionally contributes its own
operator-chosen level (1-4), which is the *only* way to exercise
levels 2-4 anywhere in the system right now.

**Shared burst engine** (`apps/orchestrator/src/soundOutput.ts`, new)
- extracted whole from `activeBuzzer.ts` (section 42's burst-pattern
engine) the moment a second sound-output consumer existed. One
function, `driveSoundOutput(processId, deviceId, plan)`, handles
constant/off/burst dispatch and the `bursts`/`lastSignature` Maps
(now keyed across every sound-output process, not just one) -
`activeBuzzer.ts` shrank to just computing its own fleet-wide
`AlarmPlan` and handing it off; `alarmAnnunciator.ts` does the same
with its own group-scoped plan. Neither file duplicates the pulse-
timer logic anymore.

**Per-tick logic** (`processes/alarmAnnunciator.ts`): for each of the 8
slots, `errorActive = group.hasActiveError || (thisSlotIsBeingTested
&& testLevel.type === 'error')` (same shape for warning) - writes both
LEDs unconditionally every tick (safe: `PUT /devices/:id/auto`
already dedupes unchanged reassertions in `log_command`, section 22's
2026-08-01 fix). Builds `{error: [...], warning: [...]}` level arrays
(real activity = level 1, held test = the chosen level) and calls the
*unmodified* `determineAlarmPlan` (`alarmPolicy.ts`) - the annunciator
needed zero changes to alarm-priority logic, only a different input.

**Real bug found and fixed along the way**: `GET /devices` started
returning `edgex: null` for the buzzer plus the last two LEDs right
after seeding - looked like a provisioning failure, but `core-metadata`
had all 17 devices registered and `UP` (confirmed directly). Root
cause: `apps/api/src/edgex.ts`'s `listEdgeXDevices()` called `/api/v3/
device/all` with no `limit` param - EdgeX's own default page size
(empirically 20) silently truncated the fleet once total device count
crossed it, something nobody had hit before this feature added 17
devices at once. Fixed with `?limit=-1` (EdgeX's own "no limit"
convention) - a real, previously-latent bug, not specific to this
feature's devices.

Verified live: full `make up-all` + one extra `api` rebuild for the
`limit=-1` fix, migration ran clean, all 19 devices (fleet-wide, not
just this feature's 17) confirmed `edgex.operatingState: UP` after the
fix. Created a real Message Group, bound Heartbeating Control's own
`critical` flag to it (the process that actually raises fleet
critical/warning - not `heartbeat-control-test` itself, a mistake
caught mid-verification, same confusion as a past session), bound
Alarm Annunciator's slot 1 to it, drove a real error via `heartbeat-
control-test`'s `simulate: true` and confirmed: slot 1's red LED
(device value) went `true`, the buzzer burst-toggled per the
configured `longBeep` pattern, unbound slots' LEDs stayed `false`.
Separately verified the test-button path directly (`PATCH testSlotIndex/
testLevel`): holding warning-tests slot 1 while its real error was
already active lit *both* red and yellow simultaneously; releasing
dropped yellow back to `false` while red (still really active) stayed
`true` - simultaneous-not-priority behavior confirmed exactly as
specified. Browser: process list shows "Alarm Annunciator", expanded
panel shows live-updating LED colors, disabled Test buttons on unbound
slots, Edit modal correctly lists/saves group bindings. Console clean,
`tsc --noEmit`/`vitest` clean on `apps/api` and `apps/orchestrator`.
All test state (message group, group membership, slot binding, message
level config, simulate flag) reset to baseline afterward.

## 46. CORE minimized to system-only processes; sound-output kinds move to target projects; process-settings/list UI consolidation

Follow-up to section 45, driven by the user's own framing of the CORE/
target-project split: CORE should stay "чистим і порожнім" (clean and
empty) - only genuinely system-level processes seeded here, everything
project-specific (which Message Groups matter, which rooms have
buzzers) belongs in the target project that actually has that context.
Confirmed narrowly before implementing (plain-text questions in
`AGENTS_TO_DO.md`, not `AskUserQuestion` - unusable for this user
mid-session, see below): **only the `processes` row and its
orchestrator runner move** - the Library node type (`alarm-
annunciator`) and every device instance (17 LEDs/buzzer for the
annunciator, the buzzer for Active Zummer) stay seeded in CORE, since
they're reusable hardware/library definitions, not project-specific
policy. Node->Device and Process->Node dependencies stay documentation-
only for now (not enforced), deliberately shaped so a future "Process
Library Import: process->nodes->devices" automation could read them
later - same for `node.yaml`'s `supports:` field.

CORE's `processes` table now seeds exactly 4 rows: Data Logger,
Heartbeating Control, Resource Monitor, Heartbeating control test.
Active Zummer (section 42) and Alarm Annunciator (section 45) both
moved to `rasbora-smart-home` as **plugin process kinds**, following
the extension-point mechanism `processPlugins.ts` already documented
(section 31/45's own note on it) - `plugins/active-buzzer/process.ts`
and `plugins/alarm-annunciator/process.ts`, each a near-verbatim port of
the deleted CORE files (`processes/activeBuzzer.ts`, `processes/
alarmAnnunciator.ts`, both removed from this repo entirely - no runner
left here for either kind). Removed via new migrations
(`1690000000044_remove-active-buzzer-process-unconditionally.ts`,
`1690000000045_remove-alarm-annunciator-process-unconditionally.ts`,
same unconditional-delete shape as section 30's temperature-control
removal, migration 035) - deletes only the `processes` row, node/device
rows explicitly untouched.

**Plugin context grew two new members.** Both moved processes need the
same beep-pattern/burst-timer engine and alarm-priority logic CORE
already has (`soundOutput.ts`'s `driveSoundOutput`/
`silenceSoundOutput`, `alarmPolicy.ts`'s `determineAlarmPlan`) - rather
than duplicate that logic per plugin, `processPlugins.ts`'s injected
context object (`apps/orchestrator/src/processPlugins.ts:48-54`) grew
from `{apiClient, logger}` to include all three, passed as plain
function arguments into every plugin's default export alongside
`register` - still zero imports from `@rasbora/orchestrator` itself,
for the same reason as before (confirmed again: a `package.json`
`exports` entry would not resolve at runtime for a plugin file mounted
outside the pnpm workspace's `node_modules` graph). A target project
that specifically wants tighter integration can still add a real `file:`
dependency on the package instead - this loader just doesn't require it.

**Message Groups renamed to "Message Casting Groups" - display label
only, scoped to `ProcessSettingsModal.jsx`.** Disambiguates from a
not-yet-built inverse ("Message Receiving Groups" or similar, for a
future process kind that reacts to a group's state rather than casting
into it - Alarm Annunciator is arguably already this shape, but its own
UI names it "slot bindings", not the group-membership language this
section covers). Deliberately NOT renamed anywhere else - the
underlying entity/table/route/field names (`message_groups`, `/message-
groups`, `messageGroupId`), and the Settings page's own card header,
are all unchanged (confirmed narrowly with the user: rename is scoped
to "у кожному попапі процесу", the popup only).

**`ProcessSettingsModal.jsx` consolidated into the single popup already
opened from a process row's first action button** - previously Alarm
Annunciator's slot bindings lived in a second, kind-specific modal
(`AnnunciatorEditModal.jsx`, opened from a gear button added to the
expanded panel) opened alongside the general Tab Groups/Message Groups
popup; the user asked for one popup only ("один основний попап з
конфігом... загальні стандартні опції, а після того блок унікальних для
процесу опцій"). `AnnunciatorEditModal.jsx` deleted; its slot-editing UI
now renders as an extra section below the standard Tab Groups/Message
Casting Groups pair, dispatched by process kind via a plain `kind ->
component` map (`EXTRA_SETTINGS_SECTIONS`, mirrors `ProcessesTable.jsx`'s
own `KIND_PANELS` idiom) - today only `alarm-annunciator` has an entry,
but the shape scales the same way that one does. State ownership needed
two passes to satisfy this codebase's stricter lint rules
(`react-hooks/set-state-in-effect`, `react-hooks/refs`): the extra
section owns its own `slots` state via a plain `useState` initializer
(safe because it only ever mounts while the modal is actually open, so
every reopen is a fresh mount - no reset effect needed), and writes its
latest edit into a parent-owned `slotsRef` only from the `CFormSelect`'s
own `onChange` handler (a ref write during a real event is always safe;
during render or inside an effect body, both got rejected live). The
parent's Save handler reads `slotsRef.current ?? process.config.slots`
- `null` means "untouched this session", a no-op write rather than data
loss - and `handleClose` resets the ref so a cancelled edit for one
process can never leak into a later save for a different one.

**`AnnunciatorPanel.jsx`** lost its gear button (config now lives
entirely in the consolidated popup above) and gained a mini
`BuzzerIndicator` for the process's own buzzer live state in its header
row next to the level selector - previously missing entirely, the
panel showed the 16 slot LEDs but nothing for the buzzer itself.

**New MINI indicator size** (`components/indicators/constants.js`):
`MINI_INDICATOR_SIZE = 30`, `MINI_BORDER_WIDTH = 3`, alongside the
existing full `INDICATOR_SIZE = 48`/`BORDER_WIDTH = 5`.
`StatusIndicator`/`BuzzerIndicator` both took optional `size`/
`borderWidth` props (defaulting to the full constants, so every existing
call site is unchanged) - `BuzzerIndicator`'s internal grille size is
now `size * 0.3` rather than a hardcoded module-level constant. Used at
the mini size in `AnnunciatorPanel.jsx`'s 16 slot LEDs (dense panel,
`radius 30px, border 3px` per the user's own spec) and the new buzzer
indicator above; used at the existing full size in the new Devices-list
expansion below.

**Nodes and Devices list pages gained expandable detail rows**, reusing
`useExpandableRows`/`ExpandToggleButton`/`ExpandAllToggleButton`
(section 39's hook, built for Processes and explicitly designed for
reuse) rather than anything new - `expandedIds` joined each page's own
`usePersistedState` defaults, a header-level `ExpandAllToggleButton`
sits next to "Actions". **Nodes**' detail row shows the raw node object
as formatted JSON (`JSON.stringify(node, null, 2)` - already have the
full row from the list, no extra fetch; user's own framing: "Поки що
показуємо стан ноди. Можеш показувати JSON. Потім будемо
допрацьовувати" - deliberately deferred, not a final design). **Devices**'
detail row (`DeviceDetailRow`) fetches the device once on expand
(`api.getDevice`, same "get once then overlay live" shape
`ActiveBuzzerPanel.jsx` already used) and overlays `useDeviceLiveState`
for the current value; renders a full-size `BuzzerIndicator`/
`StatusIndicator` for `active-buzzer`/`led` device types (matching what
Processes -> Active Zummer already shows), raw `String(value)` for
every other type for now (explicit user answer: "Показуй поки що сире
значення").

**Two more real, pre-existing bugs found live during this section's own
verification pass**, both fixed via new non-destructive migrations (CORE
via `node-pg-migrate`, smart-house via a new numbered `migrate-extra`
SQL file) rather than editing already-applied ones:

- **`ON CONFLICT (name)` idempotency mismatch** in smart-house's own
  `migrations/001_seed_thermal.sql`: `migrate-extra` re-runs every SQL
  file on every container start (section 31), so its seed INSERT must
  stay idempotent - but `name` is the user-editable display name, and
  these three devices had since been renamed via the UI ("Сенсор
  температури"/"Нагрівач"/"Охолоджувач"), so the old conflict target no
  longer matched and every restart attempted a fresh INSERT, colliding
  instead on the separate `devices_edgex_device_name_key` constraint -
  `rasbora-smart-home-migrate-extra` was crash-looping on this found
  live while seeding this section's own `house-buzzer-01`. Fixed by
  switching the conflict target to `edgex_device_name` (the stable
  identity column) in `001_seed_thermal.sql` and the new
  `002_seed_house_buzzer.sql`.
- **Nodes' `heartbeat_control` stuck at the bare `{}` column default**:
  migration `1690000000025_add-heartbeat-control-to-entities.ts`'s own
  backfill only covered `processes`/`devices` ("No nodes exist yet...
  nothing to backfill", true when written) - nodes created since
  (`example-thermal-node-01`, migration 031; `alarm-annunciator-01`,
  migration 043) inherited the bare default and were never backfilled.
  `GET /heartbeat-controls` already lists node-type entries alongside
  devices/processes, and `HeartbeatEditModal.jsx` reads `.warning.level`
  unconditionally - would crash for any node whose `heartbeat_control`
  is missing the key entirely (same bug class as the device-side gap
  section 45 already fixed once). Fixed with CORE migration
  `1690000000046_backfill-node-heartbeat-control-defaults.ts` and
  matching smart-house migration
  `005_backfill_thermal_node_heartbeat_defaults.sql` (same rich shape as
  migration 025's own backfill). Verified: CORE's node now shows a
  proper rich `heartbeatControl`; smart-house's backfill affected 3 rows
  (`thermal-node-01` plus two renamed rows), confirmed via `GET /nodes`.

Verified live end to end: full `make up-all` in both `rasbora` and
`rasbora-smart-home` (the latter needed a second full rebuild after
an earlier verification pass mistakenly only restarted `migrate-extra`,
leaving the UI container stale and the new settings-modal section
invisible until caught). CORE's Processes list shows exactly the 4
system rows. Smart-house's Processes list shows Active Zummer and Alarm
Annunciator, both running; opening Alarm Annunciator's settings shows
Tab Groups, Message Casting Groups, and the consolidated "Alarm
Annunciator - slot bindings" section together in one popup; the panel's
16 LEDs render visibly smaller than the Devices page's 48px indicators,
with a mini buzzer indicator next to the level selector. CORE's own Data
Logger settings popup confirms the rename displays correctly there too
("Message Casting Groups" with real checkboxes). Devices list expansion
shows live LED/buzzer indicators for the relevant device types. Both
tabs' consoles clean throughout.

## 47. Control Node - Raspberry Pi watchdog board (CORE library + first real CAN backend + Heartbeating Control for nodes)

`devices/nodes/control-node/` (AGENTS_TO_DO.md, 2026-08-09 "НОДА
КОНТРОЛЮ", spread across several rounds of Q&A - read that thread for
the full requirement derivation, this section is the distilled result).
An STM32F103C8T6 ("Blue Pill") + WCMCU-230 (VP230 chip, a pin-compatible
SN65HVD230 clone, 3.3V-native - corrected 2026-08-11 from an earlier
MCP2551 speculation once real hardware was in hand) board, mounted in
the same enclosure as the Raspberry Pi running Rasbora, on the
enclosure's own CAN bus. Two entirely independent heartbeat directions,
both real for the first time in this platform:

- **Node -> Rasbora** (does the board's firmware/link work?): a new
  `sensor/heartbeat` device type (a free-running `Uint32` counter,
  incremented once/sec by firmware) is the first real producer
  Heartbeating Control (section 28) has ever had for a *node* - that
  feature was process-only until now (its own runner's comment used to
  say so explicitly). Closing this gap needed real backend work, not
  just a config value: `apps/api/src/heartbeatControl.ts` gained
  `touchNodeHeartbeats`/`getNodeLastSeenAt`/`getNodeHeartbeatStopped`
  (node-typed siblings of the process-only functions already there),
  `routes/nodes.ts` gained `POST /nodes/heartbeat` (node-side
  counterpart of `POST /processes/heartbeat`) and now merges live
  `heartbeatStopped`/`heartbeatLastSeenAt` into `GET /nodes` the same
  way `routes/processes.ts` already did for processes.
  `apps/orchestrator/src/processes/heartbeatControl.ts`'s `runHeartbeatControl`
  now evaluates nodes too (refactored its process-only loop into a
  shared `evaluate()` helper called for both `apiClient.listProcesses()`
  and the new `apiClient.listNodes()|` - same `skippedTicks`/WEM logic,
  `stale_process_*`/`stale_node_*` WEM codes keep the two kinds from
  colliding). Bonus fix along the way: `nodes.last_heartbeat_at` (a
  legacy column from the original scaffold, already displayed by
  `NodesList.jsx` but never written by anything - a real pre-existing
  gap, not introduced here) is now populated by the same
  `touchNodeHeartbeats` call.
- **Rasbora -> node** (does the control system have a pulse?): a new
  `actuator/pulse` device (`Bool`, written `true` every orchestrator
  tick) - the node's firmware watches for this arriving over CAN and
  drives its own 100% autonomous LED/buzzer/reset-attempt escalation
  entirely independent of Rasbora, since the whole point is it must
  keep signaling even after Rasbora itself has crashed. None of that
  escalation logic exists anywhere in this repo - it's firmware-only, see
  `devices/nodes/control-node/firmware/`.

**Why two new device types, not one "environment" device**: the target
sensor (AHT10/AHT20, chosen over the originally-proposed DHT11 for its
I2C hardware peripheral vs. DHT's fragile software-bit-bang timing) is
one physical chip reporting both temperature and humidity, but this
library's Device is atomic (section 30/32) - `sensor/temperature`
(reused as-is, its "Example" EdgeX profile branding is cosmetic, not
shown in Rasbora's own UI) plus a new `sensor/humidity`, not a
compound device. A DS18B20 (1-Wire, temperature-only) is a temporary
bring-up stand-in before AHT10/AHT20 physically arrives - same
`sensor/temperature` device type, just a different firmware driver
(`config.h`'s `SENSOR_USE_AHT`), and the humidity device simply isn't
wired to anything real yet on that instance (`humidityDeviceId` absent/
null in the process's own config - see below).

**`input/button` graduated** from its catalog-only entry (library.json +
icon.svg + docs stub, section 44) to the full file set - the "Mute
Beeper" button is its first real consumer, same graduation `led`/
`active-buzzer` already went through for Alarm Annunciator (section 45).

**LED/buzzer got real Dev Simulator visuals for the first time** -
`LedControl`/`LedSimulator` (new) and `ActiveBuzzerSimulator` (new,
alongside the pre-existing `ActiveBuzzerControl`), registered in
`builtinDeviceTypes.js`. `led` gained an optional `capabilities.color`
hex hint (consumed by both `LedControl` and `DevicesList.jsx`'s own
inline `StatusIndicator` usage) so this node's green/yellow/red trio (and
any future instance) can render its actual intended color instead of
every LED in the app looking identical - backward compatible, absent
`color` still falls back to `StatusIndicator`'s existing default blue
(Alarm Annunciator's 16 LEDs unaffected). **Real bug found and fixed
live**: `DevSimulator.jsx`'s `CustomSimulator` branch always called
`handleSimulate` (the readOnly-only `.../simulate` endpoint) regardless
of the underlying device's own `readOnly` flag - worked by accident for
the one prior `CustomSimulator` (`light-regulator`) only because that
happens to be readOnly; broke immediately (400 "not read-only") the
moment a non-readOnly type (`led`, `active-buzzer`) got one. Fixed to
match the same `readOnly ? handleSimulate : handleWrite` branch the
generic `NumericStepper` path already used.

**`ProcessMetrics` generalized** (`apps/api/src/processRegistry.ts`,
`Record<string, number>` instead of a hardcoded `{cpu, ram, disk}`) -
`control-node`'s own `{temperature, humidity}` reading now shares the
exact same `POST /processes/:id/metrics`/live-broadcast path
`resource-monitor` (section 21) already established, not a parallel
mechanism.

**Where the process runner lives**: `rasbora-aquarium/plugins/
control-node/process.ts` (the target project owns the real instance's
behavior), *not* this repo - same split `temperature-control` already
established (AGENTS_TO_DO.md, 2026-07-29 "chistiy proekt"). Each tick:
writes `Pulse`, reads `Heartbeat` and touches the node's liveness only on
an actual value *change* (EdgeX's CAN transport caches "latest frame"
with no expiry - a value that never changes would misread as "still
alive" forever, see `sensor/heartbeat`'s own contract.schema.ts), reads
Temperature/(optional)Humidity for two-sided min/max/warnMin/warnMax WEM
checks (unlike resource-monitor's own ceiling-only thresholds - both a
floor and a ceiling matter for an enclosure reading). Config field names
are `env`-prefixed (`envTempMin`/`envTempMax`/...) specifically to avoid
colliding with resource-monitor's own plain `tempMax`/`tempWarnMax` on
the *same* `ProcessRecord.config` TypeScript type (a real duplicate-key
compile error caught during this session, not a hypothetical). **This
process kind's own detail panel** (`ControlNodePanel.jsx`, CORE's
`KIND_PANELS`) stays in this repo though, same precedent as
`TemperatureProcessPanel.jsx` - four steppers per metric (Warning/Error
× Min/Max), humidity row only rendered when the process's own config
actually has a `humidityDeviceId`.

**CAN backend - first real (non-`virtual`) physical device in this
project.** `apps/device-service`'s `physical`/`transport: can` backend
(`internal/driver/backend.go`, `internal/transport/can/`) was already
fully implemented but had never been exercised by an actual device
profile before this. This node's 9 devices are still seeded
`backend: virtual` in `rasbora-aquarium/extra-res/devices/
control-node-devices.yaml` for now (matching `example-thermal-node`/
Alarm Annunciator's own dev-first precedent) - concrete CAN arbitration
IDs are assigned and documented in `devices/nodes/control-node/
firmware/src/config.h` and `devices/nodes/control-node/docs/
wiring.md`, ready to copy into that device-list's `protocols.transport`
block once the board and its CAN transceiver are physically wired to the
enclosure's bus.

**Firmware** (`devices/nodes/control-node/firmware/`, PlatformIO +
STM32duino/Arduino framework, not raw CMSIS/HAL): `config.h` centralizes
every timing/pin/CAN-ID constant per explicit instruction ("ВСІ часові
таймери... ПРОПИШИ В КОНСТАНТИ"); `watchdog.cpp` is the core autonomous
state machine (`launched` flag latches true forever on first pulse, one
shared "time since last pulse" clock drives the `>2s` LED-alarm
threshold, the 1/2/3-minute buzzer escalation, and the 5/15/30-minute
forced-reset schedule - all as literal constants traceable to the
user's own spec in AGENTS_TO_DO.md); zero dependency on CAN/Rasbora
being reachable, by design. **Written but not yet build/flash-tested
against real hardware** (Blue Pills hadn't arrived when this was
written) - see the firmware's own README.md for what to verify once they
do.

Verified live (the software/backend half only - no physical board
exists yet): full `rasbora-aquarium` stack (`make up-all`, alongside
Rasbora's own already-running stack, container names/host ports
checked for collisions first per this package's own `../CLAUDE.md`
convention). Migration applied idempotently (`node/9 devices/process`
inserted, re-run-safe via `ON CONFLICT (edgex_device_name)` - not
`(name)`, the exact bug class documented on smart-house's own
`001_seed_thermal.sql` history). `device-service` registered all 9
devices with `core-metadata`. `GET /processes` showed the resolved
config (device ids, thresholds) and live `{temperature: 22, humidity:
45}` metrics. Simulated the `Heartbeat` counter changing twice via
`PUT /devices/:id/simulate` - `GET /nodes` correctly populated
`heartbeatLastSeenAt`/`last_heartbeat_at`; left it unchanged afterward
and confirmed Heartbeating Control correctly raised a critical WEM entry
("hasn't sent a heartbeat in N ticks") once past its 10-tick error
threshold, then confirmed it cleared on the next simulated change.
Dev Simulator: clicking the green LED/buzzer rows now shows the correct
green/red color (not a generic checkbox, and not a 400 error - the
readOnly-branch bug above was caught by this exact click). Control
Node's own detail panel renders both metric rows with the seeded
threshold defaults. Console clean throughout.

## 48. Partial physical network - live physical/simulated redirect per Node or standalone Device

AGENTS_TO_DO.md, 2026-08-09/10 - lets a Node (or a standalone Device,
`node_id IS NULL`) be switched between its physical EdgeX identity and
an opt-in simulated twin, **live**, from the UI. Directly revisits
section 6's own "physical/virtual is config-time only, not a live UI
toggle... nobody actually needs day-to-day" call - a second real need
showed up (dev/prod bench-testing: some nodes physically on the bench,
others simulated, switching which is which without a redeploy) - but
does **not** touch that flag or `apps/device-service`'s own config-time
`backend` resolution at all. This is a deliberately separate, additive
axis living entirely in `apps/api` - `backend.go`'s own hot-swap-safety
reasoning stays exactly as valid as it always was for what it actually
governs.

**Why not two Postgres device rows** (the earliest shape considered):
would double Node/Device Group membership, fragment
`log_command`/`log_device` history across a switch, and force every
list view to somehow show "which of these two rows is the *real* one"
right now. Real finding that made the alternative cheap instead:
`dualDevicesModel.publishReading`/every other bus-facing call already
keys everything off the stable Postgres `device.id`, never the EdgeX
device name - nothing downstream (UI, the live WS feed, a process's own
`apiClient.getDevice(id)`) has ever seen an EdgeX name at all. So one
row, two possible EdgeX identities, redirect only where the name is
actually resolved:

- **Schema** (migration `1690000000048_add-simulated-mode`):
  `nodes.simulated boolean`, `devices.simulated boolean`,
  `devices.edgex_device_name_simulated text` (nullable). `simulated`
  only carries independent meaning for a standalone device - a node-
  attached one always defers to its own node's flag instead (the
  switching granularity the user asked for: "для нод і пристроїв-
  сиріт", not per-device-within-a-node). "Opt-in" needed no separate
  flag - a device with no twin provisioned (`edgex_device_name_simulated`
  null) simply has nothing to redirect to.
- **Resolver** (`routes/devices.ts`'s new exported `resolveEdgexName`):
  one function, called everywhere `device.edgex_device_name` used to be
  read directly (~8 call sites - `GET /devices`, `GET /devices/:id`,
  the four write paths via a generalized `requireEdgeXDevice` returning
  `resolvedEdgexName`, `POST /devices/:id/log`, and the Model State
  Validator's own sibling-device reads in `checkForbidden`). Needed a
  `SELECT_DEVICE_WITH_NODE` join (`devices` LEFT JOIN `nodes` for
  `node.simulated`) alongside the existing `SELECT_DEVICE_LIST_BASE`,
  since `findDevice`/`findDeviceByNodeAndName` previously queried
  `devices` bare, with nothing to resolve a node-attached device's
  *effective* simulated-ness against.
- **API**: `PATCH /nodes/:id/simulated` (rejects turning simulated on
  when not one single child device has a twin - otherwise it would
  silently be a no-op, indistinguishable from a bug) and
  `PATCH /devices/:id/simulated` (rejects outright for a node-attached
  device - "toggle the node's own simulated mode instead", not a
  silent no-op either, since `resolveEdgexName` never even reads that
  device's own column once it has a `node_id`). Both `requireAuth`;
  `log_command`'s own `action` CHECK constraint gained `'simulated-on'`/
  `'simulated-off'` (same migration) - the node-level entry has no
  `device_id`/`process_id` to attach to (that table has no `node_id`
  column, not added in this pass), so its `value` just carries the
  node's own id/name instead of being omitted entirely.
- **UI**: a compact `IconButton` (swap-horizontal icon, `secondary`/
  outline when physical, `info`/solid when simulated, disabled when no
  twin exists) on `NodesList.jsx` and `DevicesList.jsx` (standalone rows
  only - hidden entirely, not shown-disabled, for a node-attached
  device), placed between the existing Settings (gear) and Expand
  buttons per the user's own explicit placement ask. `GET /nodes` grew
  a computed `has_simulated_twin` (`EXISTS` subquery against `devices`)
  so the list view can disable/enable the switch without a second
  per-row fetch, same "resolve everything the list needs in one query"
  idiom `SELECT_DEVICE_LIST_BASE` already established for Devices.

**Explicitly deferred, per the user's own direction** (confirmed
2026-08-10, "сервісний режим... на відповідальність інженера"), not
forgotten:
- **No safety guard on switching an actuator mid-command.** Flipping a
  node from physical to simulated while it's actively driving real
  hardware leaves the physical side exactly where it last was - nothing
  forces a safe/neutral value on the way out. Left as a hook point for
  a future guard (possibly firmware-side too, per the user), not built
  now.
- **No value-continuity seeding.** A freshly-simulated twin does not
  inherit the physical side's last reading - confirmed live (see
  below): switching a temperature device from physical (22°C) to
  simulated (30°C, the twin's own separately-seeded value) is a real
  discontinuity, deliberately left as an engineer-managed concern.

Verified live end to end on `control-node-01` (rasbora-aquarium) -
provisioned two representative simulated twins (`control-node-led-
green-sim` Bool, `control-node-temperature-sim` Float32 - deliberately
different seeded values, 22°C vs 30°C / false vs true, specifically so
switching is visually unambiguous), linked via a plain `UPDATE` in
`001_seed_control_node.sql` (not part of the base `INSERT`, so which
devices get twins stays independent of the base seed). Real bug caught
and fixed during this verification: `SELECT_DEVICE_LIST_BASE`'s new
`n.simulated AS node_simulated` column broke both of its own `GROUP BY
d.id, n.name` call sites (`42803`, Postgres requiring every selected
non-aggregate column in the `GROUP BY`) - `GET /devices` returned a raw
500 until both were extended to `GROUP BY d.id, n.name, n.simulated`.
Confirmed via curl: `GET /devices/13` read `22` before toggling
`control-node-01` to simulated, `30` immediately after, with no restart
and no change to the request itself. Wrote `false` to the LED while
simulated, switched back to physical, and confirmed the physical side's
own value was untouched (`false`, its own pre-existing state, not
overwritten by the simulated-side write) - twin isolation working as
designed. Confirmed both rejection paths (`PATCH .../simulated` on a
node-attached device; `PATCH /nodes/:id/simulated` with no twin
anywhere - exercised via `alarm-annunciator-01`, which has none). In
the browser: `NodesList.jsx`'s switch went solid blue on toggle, gray
again on toggle-back, `alarm-annunciator-01`'s own switch stayed
disabled throughout (no twin provisioned for that node at all).

**Visual polish follow-up (2026-08-10):** the IconButton toggle above
was replaced with the existing `Switch` component (gray/`#d3d3d3` when
physical, red/`#e55353` when simulated - not the earlier blue "info"
state) on both `NodesList.jsx`/`DevicesList.jsx`, and a simulated row
(main row *and* its own expanded detail row) now gets `color="warning"`
- the same contextual-row-tint convention already used elsewhere for
critical/warning state. `DevicesList.jsx`'s tint uses a computed
`effectivelySimulated` (`node_id === null ? device.simulated :
device.node_simulated`) so a node-attached device tints correctly by
its *parent's* flag, not its own always-`false` column. Both list pages
also gained the same `border-bottom-0`-when-expanded idiom
`ProcessesTable.jsx` already used (removes the line between a row and
its own expansion) - a plain visual-consistency request, unrelated to
simulated mode itself, done at the same time since both list pages were
already being touched.

**Investigated separately, not a bug:** enabling `simulated` on
`control-node-01` and immediately seeing Heartbeating Control flag it
critical ("hasn't sent a heartbeat in 11833 ticks") turned out to be
unrelated to the toggle - `control-node-heartbeat` has no simulated
twin at all, so `resolveEdgexName` returns its physical name either
way. The real cause: restarting `device-service` earlier in this same
session (to load the two new `-sim` device-list entries) reset every
virtual device's value back to its own YAML `initial.X`, including
`Heartbeat` back to `0` - and nothing auto-increments it in this all-
virtual dev setup except a manual `.../simulate` call, so it had simply
sat stale for the ~3.3 hours since. Confirmed live: a fresh simulated
write to `Heartbeat` cleared the alarm instantly with `simulated` still
on. Real firmware (once flashed) increments this every second on its
own, so this specific staleness mode won't recur outside this all-
virtual bring-up state.

**Correction (2026-08-10) - that diagnosis was incomplete.** The user
reported the same alarm recurring minutes later, still with `simulated`
on - correctly pointed out this needed a real fix, not just an
explanation. The actual gap: `simulated` mode is meant for bench-
testing/service state (the user's own framing, "сервісний режим") -
a node in that state has, by definition, no real hardware link for a
heartbeat to arrive on, so `heartbeatControl.ts`'s own staleness check
was raising a **permanent, un-actionable** alarm for any node currently
simulated, not a transient one that would self-resolve. Fixed:
`NodeRecord` (orchestrator `apiClient.ts`) gained `simulated`;
`heartbeatControl.ts`'s shared `evaluate()` now skips any entity with
`simulated: true` outright, before even checking `stoppable`/
thresholds - a node's own heartbeat is simply not evaluated at all
while simulated, the same way `stoppable` already exempts an entity
from evaluation, just on a different, orthogonal condition. Verified
live both directions: switching `control-node-01` to `physical` while
its `Heartbeat` device was still stale correctly re-raised the same
error immediately; switching back to `simulated` correctly suppressed
it again, staying clear well past the point it would otherwise have
tripped.

## 49. Control Node firmware - first real hardware milestone (build + flash succeed)

2026-08-10/11 - the user's Blue Pill and ST-Link V2 (clone, `A73-
STLINK-V2`) arrived; this is the first point section 47's firmware
(`devices/nodes/control-node/firmware/`, written untested) actually met
real silicon.

**Toolchain, from nothing to a working flash, in order:**
- `stlink-tools` (apt) for `st-info`/basic SWD probing - confirmed the
  ST-Link enumerates over USB but `st-info --probe` initially failed
  without `sudo` (`access error`) even though the package's own udev
  rule (`MODE:="0666"`) was already correct - the board had been
  plugged in *before* the package installed that rule, so it never
  retroactively applied; an unplug/replug (or `udevadm control
  --reload-rules && udevadm trigger`) fixed it. Confirmed device:
  `STM32F1xx_MD`, chipid `0x410`, 20KB SRAM, **128KB flash** - not the
  nominal 64KB a "C8T6" implies, a well-documented trait of many C8T6
  clones actually carrying a CBT6 die underneath; harmless bonus, not
  something this firmware currently relies on (still builds against
  the board definition's own 64KB figure).
- PlatformIO Core, via the official `get-platformio.py` installer
  (isolated venv at `~/.platformio/penv`, no system Python pollution,
  no `sudo` needed for the installer itself) - needed `python3.12-venv`
  (apt, `sudo`) first, the installer fails cleanly with that exact
  instruction if it's missing.

**Real build bug, found and fixed**: `pio run` failed compiling the
STM32_CAN library - `CAN_HandleTypeDef`/`CAN_BS2_*TQ`/`HAL_CAN_*`
symbols all "not declared", `struct stm32_can_t` reported as having no
`handle` member. Root cause: STM32duino's default HAL config
(`stm32f1xx_hal_conf_default.h`) does define `HAL_CAN_MODULE_ENABLED`,
but only when nothing overrides it - this board/library combination
needed it forced explicitly via `platformio.ini`'s `build_flags`
(`-D HAL_CAN_MODULE_ENABLED`) rather than relying on the default path;
the STM32_CAN library's own header (`STM32_CAN.h`) documents this exact
flag as the fix in a comment, once you know to go looking for it. Not
a design flaw in this firmware's own code - a real gap in how the
STM32_CAN library documents its own prerequisites, same "real bug
caught live" pattern as everything else in this journal.

**Real hardware correction**: the CAN transceiver actually in hand is a
WCMCU-230 (VP230 chip, pin-compatible SN65HVD230 clone, 3.3V-native) -
not the MCP2551 (5V part) speculated in section 47/`docs/wiring.md`
before hardware existed. `docs/wiring.md` and `node.yaml` corrected;
arguably a better fit for this board than a 5V transceiver would have
been anyway (no logic-level mismatch to reason about between the Blue
Pill's own 3.3V I/O and the transceiver's TXD/RXD).

**Verified so far**: `pio run` builds clean (RAM 7.7%/1568B, Flash
44.5%/29180B against the nominal 64KB figure). `pio run --target
upload` via `openocd`+`stlink`: "Programming Started" -> "Programming
Finished" -> "Verify Started" -> "Verified OK" -> "Resetting Target".

**Not yet verified**: the firmware was flashed to an otherwise-unwired
chip (no LEDs/buzzer/sensor/CAN transceiver connected yet at flash
time) - only "builds, flashes, resets without hanging" is confirmed,
not any of `watchdog.cpp`'s actual behavior. Next planned check (not
yet done): wire a single LED to PA1 (yellow) and confirm a ~1Hz blink,
proving the state machine genuinely runs in real time before wiring
the rest of the board.

## 50. Control Node - pulse/heartbeat switched to real CAN, container CAN access, a profile/device update gotcha

2026-08-13 - continuing from section 49, with the board now on a real
CAN bus reachable from the dev host via a Y4126-CAN-PRO-2 USB-CAN
adapter (enumerates as `0c72:000c PEAK System PCAN-USB`, a compatible
clone; picked up by the kernel's own `peak_usb` driver, exposed as
plain SocketCAN `can0` - no vendor software needed).

**Two of the node's nine devices switched from `virtual` to
`physical`/CAN** - `control-node-pulse` and `control-node-heartbeat`
only (`rasbora-aquarium/extra-res/devices/control-node-devices.yaml`),
deliberately not the other seven (LEDs/buzzer/sensor/button), whose own
physical wiring/bench-testing hasn't happened yet. Each device now
carries `protocols.transport: {type: can, bus: can0}`; the CAN
arbitration ID itself (`canId: "0x300"`/`"0x301"`) was added to the
`Rasbora-Pulse`/`Rasbora-Heartbeat` **profiles**
(`devices/standalone/actuator/pulse/`,
`devices/standalone/sensor/heartbeat/`, plus their baked
`apps/device-service/res/profiles/` copies) - confirmed by reading
`internal/transport/can/mapping.go`/`transport.go` directly that
`canId`/`byteOffset` resolve from the EdgeX device **profile's**
resource attributes (`req.Attributes`, populated by device-sdk-go from
`DeviceResource.Attributes`), not from anything per-device-instance.
This is a real, load-bearing limitation worth flagging: **a profile
shared by multiple device instances can only ever have one CAN mapping
for all of them.** `Rasbora-Pulse`/`Rasbora-Heartbeat` are safe
today (control-node is the only device using either profile anywhere in
the package), but `Rasbora-Led` is not - it's shared by all three of
control-node's own LEDs (green/yellow/red), which the real firmware
distinguishes only by `byteOffset` within one shared CAN ID (`0x303`).
Going physical for the LEDs as currently modeled would make all three
resolve to the same mapping. Not fixed now (LEDs are still virtual) -
whoever does that migration will need either per-instance profiles
(`Rasbora-Led-Green`/`-Yellow`/`-Red`) or a code change letting
`protocols.transport` on the device instance override/supplement the
profile's attributes. The `control-node-devices.yaml` file's own
original comment claiming `canId`/`byteOffset` belonged on the
per-device `protocols.transport` block (written before this transport
code existed) was simply wrong and has been corrected in place.

**Gotcha found live: editing a profile/device YAML on disk does nothing
to an already-seeded EdgeX instance.** device-sdk-go's own bootstrap
only creates a profile/device if the name doesn't already exist yet -
restarting `device-service` after editing `Rasbora-Pulse.yaml` logged
`"Device Profile Rasbora-Pulse exists, using the existing one"` and
genuinely left the live profile (verified via `GET
/api/v3/deviceprofile/name/Rasbora-Pulse` against core-metadata,
`127.0.0.1:59982` on this dev host) with no `canId` attribute at all.
Same story for the device's own `protocols` block. Fixed by pushing the
change directly against core-metadata's own API instead of relying on
device-service's own seed-on-boot path:

```
curl -X PUT -F "file=@apps/device-service/res/profiles/Rasbora-Pulse.yaml" \
  http://127.0.0.1:59982/api/v3/deviceprofile/uploadfile

curl -X PATCH http://127.0.0.1:59982/api/v3/device -H "Content-Type: application/json" \
  -d '[{"apiVersion":"v3","device":{"name":"control-node-pulse","protocols":{...}}}]'
```

(`PATCH /api/v3/device` needed a top-level `"apiVersion":"v3"` sibling
of `"device"` - EdgeX's `Versionable` embed - a 400 without it, easy to
miss.) Worth remembering for any future edit to an already-seeded
device/profile, not just this one - the "safe" path of just editing the
YAML and restarting the container only actually works for a *brand
new* device/profile name that's never existed before.

**Container access to the real CAN bus**: discussed two options with
the user - `network_mode: host` for the `device-service` container
(the textbook Docker+SocketCAN pattern) vs. moving just the `can0`
interface into that container's own network namespace. Investigating
`device-service`'s actual startup path
(`CMD ["./device-service", "-cp=keeper.http://edgex-core-keeper:59890",
"--registry"]`, `docker-compose.edgex.yml`) showed `network_mode: host`
would be far more invasive than it first looked: it resolves
`edgex-core-keeper` (and, via keeper's own shared config, core-metadata/
core-data/core-command/the message bus) purely by compose-network DNS
name, none of which exist under host networking - fixing it would mean
republishing several currently-internal-only ports across at least
four other compose services (one, `edgex-core-metadata`, is already
published but on a *remapped* host port, `59982`, which would need to
become `59881` to line up) plus `extra_hosts` entries pointing every
one of those names back at `127.0.0.1`. The netns-move option touches
none of that - `device-service` keeps its normal compose network for
everything else, gains only the one interface. Chosen. Implemented as
`rasbora-aquarium/scripts/attach-can-bus.sh` (+ `make
attach-can-bus`) - `sudo ip link set can0 netns <device-service's PID>`
then bitrate/up inside that namespace via `nsenter`. Deliberately not
wired into `up-all`/`edgex-up` - CAN hardware isn't present on every
dev machine or every target project.

**Correction, live-verified same day**: the "a plain `docker restart`
reuses the existing netns" assumption above turned out to be wrong for
this container - restarting `device-service` returned `can0` to the
*host*'s root namespace (confirmed by seeing it reappear there), not
just any full recreate. So `make attach-can-bus` needs re-running after
*any* container restart, not only `--force-recreate`/rebuild/`down`+
`up` as originally guessed - a smaller but real correction to the
tradeoff that led to picking this approach; still meaningfully less
invasive than `network_mode: host` would have been.

**A second gotcha found during the same live test**: `device-service`'s
`busConn` (one cached raw CAN socket per interface name, opened lazily
on first use, "no expiry" by design - see `internal/transport/can/
bus.go`) went stale after `can0` was moved out of and back into the
container's namespace for diagnostics (to isolate a wiring problem from
a container problem - see below). The cached socket kept accepting
writes into a void and errored on send with `no such device or
address`, silently, until `device-service` itself was restarted to open
a fresh socket against the now-stable interface. Anything that
manipulates `can0`'s namespace after `device-service` has already
opened it needs a `docker restart rasbora-aquarium-device-service`
afterward, every time - not just once at initial attach.

**End-to-end live verification, 2026-08-13**: with `control-node-pulse`/
`control-node-heartbeat` on `physical`/CAN and `can0` correctly attached
to the container's namespace, `candump` inside the container showed
Rasbora's own `CAN_ID_PULSE` (0x300) writes reaching the bus
continuously and the board's `CAN_ID_LEDS` mirror (0x303) settling into
`00 00 00` (green blinking/off between blinks) rather than cycling back
to `Booting`/`PulseLost` - the full physical loop closed with no manual
`cansend` involved, matching section 49's "next step" exactly. One
red herring along the way, worth remembering for next time: an
apparent zero-RX/zero-errors dead bus (rx_packets stuck at 0, no
errors at all) turned out to be a real loose/miswired CAN connection on
the user's bench, not a software problem - confirmed by testing `can0`
directly on the host (bypassing the container/netns entirely) before
and after the physical fix, which is a good general bisection technique
for "is this the software or the wire" on this kind of setup.

**Also found stale and fixed**: `rasbora-aquarium/migrations/
001_seed_control_node.sql`'s own `backend` column for these two devices
(hardcoded `'virtual'` at INSERT time) - purely informational/UI-facing
(the actual EdgeX-side switch is what's described above), but was
showing `virtual` in the Devices API/UI despite the real backend now
being physical. Fixed in the migration file for future/fresh
deployments, and via a direct `UPDATE devices SET backend = 'physical'
WHERE edgex_device_name IN (...)` against the already-seeded row, since
this migration's own `ON CONFLICT DO NOTHING` idempotency (by design,
see the migration's own header) means editing the migration file alone
never retroactively touches a row that already exists - the same
"editing the source doesn't touch an already-seeded/already-created
thing" shape as the EdgeX profile/device gotcha above, just one layer
further out (Postgres, not EdgeX metadata).

## 51. Control Node - buzzer crackle bug, LEDs/buzzer live-verified, passwordless attach-can-bus

2026-08-14 - LEDs and the buzzer wired to real peripherals and
confirmed working ("Світлодіоди і функціонал STM32 працюють супер").

**Real firmware bug found and fixed**: the buzzer crackled/broke up
periodically while sounding, on every stage. Not a hardware quirk -
`buzzer.cpp`'s `buzzerUpdate()` called `tone()`/`noTone()`
unconditionally every time it ran, and it runs every `loop()`
iteration with no throttling (`main.cpp` calls it unconditionally each
pass). STM32duino's `tone()` resets the underlying hardware timer on
every call; at `loop()`'s effectively-unbounded rate that reset the
waveform hundreds to thousands of times a second, audible as a crackle
riding on top of the actual tone. Fixed by tracking the currently-
playing frequency in a static and only calling `tone()`/`noTone()`
again when the target actually changes (0 Hz = silent) - one small
`setTone()` helper, same idea in all three stages (short beep, long
beep, the two-tone continuous alarm). Rebuilt, reflashed via ST-Link,
user-confirmed crackle gone on all three stages.

**Passwordless `make attach-can-bus`**: the script from section 50
needed the user to type a sudo password on every single invocation
(every device-service restart, per that section's own correction).
Split it in two rather than granting blanket `NOPASSWD` on raw `ip`/
`nsenter` (a much coarser grant - any local process could then remap
network namespaces without a password): `scripts/attach-can-bus.sh`
stays unprivileged (resolves the container PID, no sudo of its own),
`scripts/attach-can-bus-root.sh` is the entire privileged surface (the
actual `ip link .../nsenter` calls), invoked via exactly one `sudo`
call. A `/etc/sudoers.d/attach-can-bus` drop-in
(`visudo -f /etc/sudoers.d/attach-can-bus`, never edit sudoers files
directly - a syntax error there can break `sudo` system-wide) grants
`NOPASSWD` for that one script path only:

```
anatolii ALL=(root) NOPASSWD: /home/anatolii/Projects/iot/rasbora-aquarium/scripts/attach-can-bus-root.sh
```

The sudoers rule is per-machine/per-user setup, not something committed
anywhere - `visudo` catches syntax errors before saving (confirmed live:
a `NOPASWD` typo, missing the second S, was caught and re-prompted for
a fix rather than silently breaking sudo).

## 52. Process management - a Library catalog for process kinds, live create/delete, "pending restart"

2026-08-14 - two gaps the user raised together: (1) `processes` rows
could only ever be added/removed via a hand-written seed migration, no
live management surface at all; (2) there was no discoverable catalog
of reusable process *kinds* the way `devices/` already is one for
device/node types - a target project wanting a new process kind had to
write one from scratch, copy-paste from another target project, or
know CORE's own `apps/orchestrator/src/processes/*.ts` existed at all.

**Design choice, per the user's own framing ("каталог має бути в
Library")**: rather than a parallel catalog system, `library_categories`/
`library_items` (section 32) gained a third `kind = 'process'` value
alongside the existing `device`/`node`, sourced from a new
`devices/processes/` tree (same `library.json`/`category.json`/
`icon.svg` conventions, same sync-on-startup + `POST /library/sync`
mechanism, `libraryCatalog.ts`'s `walk()` just gained a third top-level
call) - no new Postgres tables, no new Dockerfile `COPY`, no new static
mount; `devices/` already gets baked into the api image and already
serves `/library-assets/library/*`. `usedTypeNames()` for kind
`"process"` joins against `processes.kind` (already exactly the right
column) instead of `devices.type`/`nodes.type`.

**One example catalog entry**: `devices/processes/example-threshold-
monitor/` - a real, working (not fake) starter template: watches one
Device against a two-sided min/max/warn range, same shape as CORE's own
`resourceMonitor.ts` and control-node's own `process.ts`, reduced to one
generic device. Explicitly labeled "(template)" - deliberately not a
migration of any real target-project process (control-node,
temperature-control, alarm-annunciator, ...) into the catalog, which
would be a separate, larger, per-process risk/sign-off decision, not
bundled into this infrastructure change.

**Live CRUD** (`routes/processes.ts`, both `requireAuth`): `POST
/processes` (name, groupId, type, kind, actions, deviceId, config) and
`DELETE /processes/:id` - deliberately unrestricted, no special-casing
"official"/`permanent` kinds, same "no special-casing" principle
`processRegistry.register()` itself already follows. Both are fully
live with no restart needed for a `kind` whose plugin is already
loaded: `server.ts`'s `tick()` calls `apiClient.listProcesses()` fresh
every tick (no caching), so a new row starts being ticked, or a deleted
one stops, within about a second either way.

**What's NOT live**: a `kind` whose plugin code isn't loaded in the
running orchestrator yet. `registerBuiltinProcessKinds()`/
`loadProcessPlugins()` (section on extension points, `processPlugins.ts`)
both run exactly once, right before `setInterval(tick, ...)` starts -
no periodic re-scan. A row created for a brand-new kind just sits
inert (`processRegistry.get(kind)` returns `undefined`, `tick()`
silently skips it, no error) until the orchestrator container restarts.

**"Pending restart" signal**: `processRegistry.list()` (orchestrator,
new) exposes currently-loaded kind names via a new `GET /process-kinds`
on orchestrator's own Fastify app (previously only `/health` existed).
`apps/api` proxies this at `GET /processes/registered-kinds`
(`config.orchestratorUrl`, defaults to the compose-network hostname:port,
`http://orchestrator:${ORCHESTRATOR_PORT}`) - tolerant of orchestrator
being briefly unreachable (mid-restart is exactly when this gets
called), returns `{kinds: [], unreachable: true}` rather than failing.
`ProcessesList.jsx` polls it every 10s (`REGISTERED_KINDS_POLL_MS`,
independent of orchestrator's own 1s tick) and passes `registeredKinds`
down to `ProcessesTable.jsx`'s `ProcessRow` - a row whose `kind` isn't
in that list gets the same `warning` row tint the Devices/Nodes pages
already use for simulated mode, plus a "Pending restart" badge next to
its status. Clears itself within one poll interval of the actual
restart, no manual page reload needed.

**Real bug found live, not obvious in advance**: the very first attempt
at `GET /processes/registered-kinds` consistently timed out (2s, then
5s) with `TimeoutError`, even though a bare `node -e` fetch to the
exact same URL from inside the same running container resolved in
~50ms every time. Root cause: Node's default libuv threadpool (4
threads) - `getaddrinfo` (what a hostname-based `fetch()` needs)
queues on it same as filesystem I/O, and `apps/orchestrator`'s own
steady per-second tick traffic hitting this same `apps/api` process
(dozens of concurrent requests/sec, `critical`/`warning`/`metrics`/
`messages`/heartbeat calls from 4+ CORE processes alone) was enough to
starve that queue under real load - a standalone script with no other
threadpool contention never saw it. Fixed with `UV_THREADPOOL_SIZE: 64`
on the `api` service (Rasbora's own `docker-compose.yml`, the
`templates/target-project/` template, and rasbora-aquarium's already
existing compose file - all three, confirmed live only in the first).
Not unique to this one route - any future outbound `fetch()`-by-hostname
added to `apps/api` would have hit the identical queueing under the
same load; this fix covers all of them, not just this one call.

**Tooling**: `scripts/add-process-kind.sh` (+ `make add-process-kind
KIND=... TARGET=... [NEW_KIND=...]`) copies a catalog entry's
`process.ts` into a target project's own `plugins/<kind>/`, best-effort
renaming the `register("...")` call's own kind string when a
`NEW_KIND` is given. Filesystem-only - the `processes` row itself is
created separately (the Library page's own "Add process" modal, or
`POST /processes` directly), and an orchestrator restart is still
needed afterward, same as always.

**UI**: `LibraryBrowser.jsx` gained a third `Processes` tab (`KINDS`
array, otherwise generic/unchanged) plus an `AddProcessModal` shown for
process-kind items only - name/group/type/deviceId/config(JSON) form,
`POST /processes` on submit. Config is a raw JSON textarea, not a
per-kind dynamic form - each kind's own `docs/README.md` documents its
own shape (see the example entry's), and building a generic
jsonb-schema-driven form editor would be real extra work for something
used this rarely. `ProcessesTable.jsx`'s `ProcessRow` gained a delete
(trash icon) button, unconditional, no confirmation dialog - matches
`NamedListManager.jsx`'s own existing delete-without-confirm
convention, not a new pattern.

## 53. Devices list redesign - Speaker category, icon/value columns, active-color, overdue highlight

2026-08-14 - a batch of Devices page changes, all confirmed live
against rasbora-aquarium's real control-node instance.

**Library: Speaker category.** `devices/standalone/speaker/`
(new `category.json`) now holds `active-buzzer` (moved, `git mv`) and a
new `passive-buzzer` type - identical single-`Bool` EdgeX contract to
active-buzzer on purpose (see `passive-buzzer/contract.schema.ts`'s own
header), the split is a firmware/hardware distinction only: a passive
buzzer has no built-in oscillator, so producing any sound at all needs
the driving MCU to generate the waveform itself (PWM/`tone()`).
control-node's own real buzzer (`control-node-buzzer`,
rasbora-aquarium) was reassigned from `active-buzzer` to
`passive-buzzer` (migration + a live `UPDATE devices SET type = ...`
for the already-seeded row, same two-step gotcha as section 50/51) once
this was noticed - `firmware/src/buzzer.cpp` genuinely drives it via
`tone()`/`noTone()`, confirmed when section 51's crackle bug was fixed.
The underlying EdgeX profile/canId (`Rasbora-ActiveBuzzer`, `0x304`)
was deliberately left unchanged - this is a Rasbora-side taxonomy
correction, not a CAN contract change. `apps/ui/src/builtinDeviceTypes.js`
registers its own `ui/control`/`ui/simulator` pair (visually identical
lamp to active-buzzer's own, on purpose).

**Devices list: icon + value columns, Name is plain text now.**
`GET /devices` (`routes/devices.ts`'s `SELECT_DEVICE_LIST_BASE`) gained
a `LEFT JOIN library_items li ON li.type_name = d.type AND li.kind =
'device'`, exposing `icon_path` per row - the same `type_name` key
`usedInProject` already matched against, so the list's own icon column
tracks whatever the Library currently has for that type, no separate
fetch. Value cell: number as-is, a green/red circle+check/x for `Bool`,
a `JSON` badge for anything compound (Device is meant to be atomic -
section 30 - this is a display-safety fallback, not an expected case).
The old `/devices/:id` route/page (`DeviceDetail.jsx`) was removed
outright - "У нас є розгортка" (the expand row already covers it); Name
is plain text in the collapsed row now, not a link to anywhere.

**Icon-on-colored-circle when active.** `device.capabilities.color`
(LED's own pre-existing per-instance hint, `AGENTS.md` sections
7/9 - "which color to show when active") is now read generically for
*any* boolean device's icon, not just `led` - `DeviceIcon` in
`DevicesList.jsx` puts the Library icon on a filled circle of that
color exactly when `value === true`, otherwise plain/transparent. Newly
editable through `DeviceSettingsModal.jsx` (a color-input field) via a
new generic `PATCH /devices/:id/capabilities` (partial jsonb merge,
`requireAuth`, same pattern as `processes/:id/config`) - previously
`color` could only be set at seed time. Same modal also gained a
`physicalId` field, rendered disabled/placeholder-only - reserved for a
future real hardware-address concept, nothing reads or writes it yet.

**Overdue/staleness row highlight (danger).** Confirmed with the user:
reuse the *existing* `data_logger_control` config
(`periodSeconds`/`error.numberSkippedPeriods`) the Data Logger process
already tracks per device (section 21-adjacent), rather than inventing
a separate threshold - a device is flagged `danger` when
`now - lastReadingAt > periodSeconds * error.numberSkippedPeriods *
1000` and that config is actually set. `lastReadingAt` prefers a live
WebSocket event's own timestamp (if one has arrived this session) over
`GET /devices/:id`'s new `readingOrigin` field (EdgeX's own reading
timestamp - **nanoseconds** since epoch, confirmed live against a real
reading, converted to ms server-side before it reaches the client) -
the fetch-once value covers a page that just loaded and hasn't seen a
live event yet, which a live-only signal can't. `danger` (overdue) wins
over the pre-existing `warning` (simulated) row tint - same "highest
severity, never both at once" precedence `ProcessesTable.jsx` already
uses. New `apps/ui/src/hooks/useNow.js` - a periodically-refreshed
current-time hook, since calling `Date.now()` directly during render is
lint-flagged (`react-hooks/purity`); starts at `0` rather than
`Date.now()` even in its lazy initializer, since that still runs during
render too.

**Not done, explicitly deferred**: point 5 of the original request
("В розгортці показуємо") turned out to be an unfinished sentence,
confirmed with the user - nothing changed in the expanded detail row's
own content beyond wiring it to the same single fetch+live `value` the
collapsed row now also uses (previously it fetched independently).

## 54. Speaker category promoted to root, Devices expand row redesigned as two key/value tables

2026-08-15, two quick follow-ups on section 53.

**Speaker is a top-level standalone category now**, not nested under
Indicator - `devices/standalone/speaker/` (sibling to `actuator/`,
`indicator/`, `input/`, `sensor/`), `git mv`'d from
`devices/standalone/indicator/speaker/`. Every reference to the old
path (imports in `apps/ui/src/builtinDeviceTypes.js`, comments in
`AGENTS.md`, the active-buzzer seed migration, device-service's own
profile/device-list YAML) was updated to match - no functional change
beyond the one real import path, everything else was descriptive.

**Devices list expand row - two borderless key/value tables**,
replacing the old LED/buzzer-specific big indicator entirely (the
collapsed row's own icon+value cell already covers that at-a-glance
role since section 53, making the indicator redundant). Left table
("Value") is the live reading side - `value`/`valueType`/`units`/
`dualState.mode`/`valueAuto`/`valueManual`/`readingOrigin` (formatted
via `toLocaleString()`), all from the same single `GET /devices/:id`
fetch `DeviceRow` already owns. Right table ("Device") is the
permanent/registry side - id/type/node/backend/EdgeX name+status/
simulated(+twin)/capabilities/data_logger_control/heartbeat_control/
created/updated. A field whose own value is compound (`capabilities`,
`data_logger_control`, `heartbeat_control`) renders as inline
monospace JSON rather than being recursively flattened - the simplest
option that stays readable, matching the user's own "якщо глибше -
можливо json" suggestion; rows whose value is `undefined` are dropped
entirely rather than showing an empty dash (a read-only sensor simply
has no `dualState`, for instance).

Real layout bug found live: a plain flex row (`d-flex flex-wrap`)
around two `<div>`s each wrapping a Bootstrap `CTable` stacked them
vertically instead of side by side, regardless of `flex-wrap` - a
`CTable` defaults to `width: 100%`, which stretches its wrapping flex
item to fill the entire flex container on its own (no room left for a
second item on the same line). Fixed by giving each `KeyValueTable`
wrapper an explicit `flex: '0 1 420px'` and adding `w-auto` to the
table itself, overriding the 100% default.

Also: the user removed the `hover` prop from `DevicesList.jsx`'s and
`NodesList.jsx`'s own main `CTable`s locally before this session
picked back up - kept as-is, not reverted (their own explicit
"add to the next commit").

## 55. "Last reading"/"Expires" as relative time, not absolute timestamps

2026-08-15 - two small follow-ups on section 54's Value/Device tables.

**`KeyValueTable` no longer renders its own `title`** - the user
removed that line locally ("Я прибрав title, саму проперю давай поки
залишимо") - the `title` prop itself is still passed in from
`DeviceDetailRow`'s two call sites, just unused for now, in case a
later change wants it back without re-threading the prop.

**"Last reading" is relative time now** ("5 minutes ago"/"just now"),
not `toLocaleString()` - reusing `formatRelativeTime`
(`apps/ui/src/utils/format.js`, already used by `NodesList.jsx`'s own
last-heartbeat column) rather than inventing a second helper. It's
typed for an ISO string but really just does `new Date(x)` internally,
so `readingOrigin`'s epoch-ms number works identically without
conversion.

**New "Expires" row** - the user noticed the overdue/staleness
threshold (section 53's `maxAgeMs`/`isOverdue`, `data_logger_control`-
based) was only ever visible indirectly, as the row turning
danger-red, never as an actual value. `DeviceRow` now also computes
`expiresAt = lastReadingAt + maxAgeMs` and passes it down to
`DeviceDetailRow`, rendered via the same `formatRelativeTime`.

This needed `formatRelativeTime` itself to grow future-timestamp
support - the old version computed `diffMs = Date.now() - target`,
which is negative for anything in the future, and its own "count >= 1"
loop never fires on a negative count, so every future timestamp
regardless of distance silently fell through to "just now". Fixed by
taking `Math.abs(diffMs)` and tracking the sign separately, rendering
`"in X <unit>(s)"` for a future target - past-timestamp callers
(`NodesList.jsx`'s own usage included) are unaffected, since the
`future` branch only ever fires when `diffMs < 0`.

## 56. Background-color rule + unified status label across Devices/Nodes/Processes, cross-tab simulation fix

2026-08-15.

**The rule, applied consistently**: error -> `danger`, warning ->
`warning`, simulation -> `info`. Previously each table had its own ad
hoc row-tint logic (Devices/Nodes both used `warning` for simulated,
colliding with the concept "warning" ought to actually mean).

**New shared `RowStatusBadge`**
(`apps/ui/src/components/table/RowStatusBadge.jsx`) - takes the exact
same `rowColor` value each table already computes for its own
`<CTableRow color=...>`, not a second parallel condition, so the label
text and the row's own background can never drift out of sync by
construction. `danger` -> "Error", `warning` -> "Warning", `info` ->
"Simulation", anything else -> "OK"/success. One deliberate
divergence, confirmed with the user: the "Simulation" label itself
reads `primary`, not `info` - the row background and the badge accent
are allowed to differ even though they share the same underlying
`rowColor` value.

**A device's read failure is an Error (2026-12-20).** A device's Status was
Error only when its value was overdue (Data Logger's limit) - a physical
device without that limit stayed "OK" with no value while its bus was down.
Now `apps/api/src/deviceReadErrors.ts` (in memory - the API is the one
reader) keeps each device's last failed live read: set by a failing EdgeX
read in GET /devices/:id, POST /devices/values (the processes' batch) and
POST /devices/:id/log (Data Logger), cleared by the next good one (a device
whose cache is its source - virtual / simulated - never counts). `readError
{message, at}` comes with GET /devices (each row), GET /devices/:id and every
`device` event (`publishDeviceReading`; a batch read publishes only a
change). `edgex.ts readValue` carries the device-service's reason (EdgeX's
`message` - "dial tcp ...: connection refused", a timeout). The Devices
list: `readError` -> danger like overdue (the status filter too), the badge's
hover and the Value tab's "Read error" give the reason. A device deleted or
rebound is forgotten. `Switch`'s defaults follow the theme too
(`var(--cui-success)`, off - the emphasis color at 25%). The reason is the
device-service's own words (`edgexReason.ts` - the innermost `message` of
core-command's wrapping, its last "->" step: "resource Power: tcp://...:
dial tcp ...: connection refused"), kept on `EdgeXError.reason`. A physical
device's row has **Read now** (GET /devices/:id - a live read, its result or
failure pushed to every open page); the physical / simulated-twin switch is
shown only where a twin exists (or the device is on it). Device values are
shown through `utils/format.js formatNumber` - 12 significant digits, the
binary floating-point noise (0.036000000000000004) cut off.
`useLiveDevice.js` merges `isOverdue` / `expiresAt` / `readError` from any
device event, not only one with a value - a failed read's event has none,
and the row turned Error only after a page reload. While `readError` is set
the row and the Value tab show "-", not the last value.
**A device's value chart (2026-12-20).** The Value tab has, beside its
table, the value since the row opened (`views/devices/DeviceValueChart.jsx`,
a number - a line, a Bool - a step 0 / 1; a translucent panel, the cursor
snaps to the nearest reading - `ChartHover`'s `HoverMarks`). Nothing is
stored: `useValueTrail` (held by the open row, so the Info tab keeps it)
takes the device's live events with a value - 10 min / 600 points. So that
the trail shows what the processes read, POST /devices/values now publishes
an event when a physical device's value changed (a steady one costs
nothing). A device that answers on request (Read now's - physical, not
simulated) has "Poll every N s" + Start / Stop: GET /devices/:id each
period, the next after the last answer, off when the row closes.

**The row tints are translucent (2026-12-20).** CoreUI's `.table-<state>`
are opaque light pastels with dark text - fine in the light theme, glaring
in the dark one. `apps/ui/src/scss/style.scss` redefines them for
primary / secondary / success / info / warning / danger: the status color
at `--ne-row-tint` (0.14 light, 0.2 dark) over the theme's own background,
the text in the body color, the border / striped / hover / active states as
multiples of the same tint. One rule for every `CTableRow color=` - the
core tables and the packages' (the aquarium's conflict rows) alike.

**All three tables gained a new leading "Status" column** (this
badge), with their next-most-important existing column moved to
position 2 right after it - Devices: **Backend**, then the
icon/value/name/type/node columns following in their previous order.
Nodes: **Health**. Processes: the ON/OFF/Running badge, renamed
**Power** in its own header to avoid colliding with the new "Status"
column's own name (matches this file's own pre-existing `power`
terminology, see the Switch's `ariaLabel`).

**Devices' old standalone EdgeX-operatingState "Status" column is
gone** - its only content (UP/DOWN/not provisioned) is still reachable
in the expand row's own "Device" table (`EdgeX status`, section 54),
just no longer duplicated as its own top-level column now that the new
label already gives an at-a-glance read. `isError` for a device is
exactly the pre-existing `isOverdue` (section 53) - no new condition
invented.

**`isError` for a node** is `health` present and neither `'ok'` nor
`'unknown'` - `'unknown'` deliberately does NOT count as an error
(means "not determined yet", not "confirmed bad") so a freshly-
registered node doesn't render red before anything has actually gone
wrong.

**Real bug found and fixed, reported live by the user**: the Devices
page never reflected a node's `simulated` flag being toggled from a
*different* browser tab - no code path re-fetched anything unless the
toggle happened on that same page. Investigated whether a live
WebSocket event already existed for this (it does not - the live
protocol only has `device`/`tick`/`process` domains, confirmed by
reading every publisher; adding a proper `node`-domain event would
need a new RabbitMQ-routed publish in `nodes.ts`'s own PATCH route,
following `dualDevicesModel.ts`'s `publishDeviceEvent` precedent).
Given the fix needed *some* form of cross-tab convergence and a full
live-event addition is real, separate scope, went with the same
polling precedent `ProcessesList.jsx` already established for its own
registered-kinds check (`DEVICES_POLL_MS = 10000`, plain
`setInterval(reloadDevices, ...)` in `DevicesList.jsx`) - confirmed
live: toggled simulation in one tab, watched the other tab's row
colors/labels update on their own within the poll interval, no manual
reload. A real live event remains the more correct long-term fix if
this class of gap shows up again for something latency-sensitive -
not built now, this specific case tolerates a ~10s convergence window
fine.

## 57. Nodes Health column removed (dead, stuck at "unknown"); follow-up: `heartbeatStopped` itself turned out wrong too

2026-08-15. The user reported their physically-connected,
actively-heartbeating control-node still showing `Health: unknown` in
the Nodes table. Root cause - `nodes.health` (migration
`1690000000000_create-nodes-table.ts`, `default: "unknown"`) is a
column that is READ everywhere but **never written anywhere** - no
route, process, or orchestrator logic updates it, ever, for any node,
confirmed by grepping the whole backend for any assignment to it. It's
permanently stuck at its schema default regardless of real
connectivity. This also meant section 56's own Nodes `isError` (based
on `health !== 'ok' && health !== 'unknown'`) was **unreachable dead
code** from the moment it shipped - `health` can structurally never be
anything but `'unknown'` today.

Rather than wiring `health` itself up to something real, the user
asked the sharper question first: given the new unified "Status"
column already exists, does a separate "Health" column - one that has
only ever shown `"unknown"` for every node, ever - carry any
information at all? No. Removed the standalone Health column entirely
(`healthColor`/its `<CBadge>` cell/header gone), same "fold into
Status, don't duplicate" reasoning as Devices' own EdgeX-status column
removal. `isError` now reads `node.heartbeatStopped` directly - the
real, already-computed Heartbeating Control signal every `GET /nodes`
row already carries (`heartbeatControl.ts`'s `getNodeHeartbeatStopped`)
- instead of the inert `health` field. The raw (still-unused)
`health` value remains visible in `NodeDetailRow`'s own JSON dump for
anyone who wants to see it - nothing is actually hidden, just not
promoted to its own top-level column anymore. `colSpan` dropped from 8
to 7 to match.

## 58. `node.heartbeatStopped` was ALSO the wrong field - real `heartbeatStale` computation added, Nodes now polls

2026-08-15, same day, one more round. The user physically unplugged
the CAN bus from the control-node to test §57's fix and reported: the
Heartbeating Control process's own row/log reacted correctly (turned
red, logged "hasn't sent a heartbeat in N ticks"), but the Nodes table
- now driven by `node.heartbeatStopped` per §57 - still showed "OK".

Root cause, found by tracing what `heartbeatStopped` actually is
(`apps/api/src/heartbeatControl.ts`'s own doc comment, re-read
carefully this time): it's `isMonitoringStopped`, the Redis-backed
**manual "Stop monitoring" toggle** from the Heartbeating Control
panel (`PATCH /heartbeat-controls/:type/:id/stopped`) - a human
on/off switch, never written by anything staleness-related. §57's own
fix swapped one wrong field (`health`, always `"unknown"`) for another
wrong field (`heartbeatStopped`, always `false` unless a human paused
it) - neither was ever the actual "has this node's heartbeat gone
stale" result. That real computation happens in
`apps/orchestrator/src/processes/heartbeatControl.ts`'s `evaluate()`
every tick, comparing `heartbeatLastSeenAt` against the node's own
`heartbeat_control.warning`/`error` skipped-tick thresholds - but it
only ever writes the result onto the Heartbeating Control **process's**
own row (WEM + `critical`/`warning` via `apiClient.setCritical`/
`setWarning`), never back onto the node itself. Nothing else in the
codebase ever computed this per-node and exposed it.

**Fix**: added `nodeHeartbeatStaleness(config, simulated, stopped,
lastSeenAt)` to `apps/api/src/heartbeatControl.ts` - a pure, sync
request-time replica of the orchestrator's own `evaluate()` logic for
a single node (same skip rules: `simulated` skips entirely, a
`stoppable && stopped` node skips, no `warning`/`error` configured
skips, no `lastSeenAt` yet skips; error takes precedence over
warning). Takes the same `heartbeatStopped`/`heartbeatLastSeenAt`
values `withLiveHeartbeat` (`routes/nodes.ts`) already fetches from
Redis per request - no extra Redis round-trip, no caching layer of its
own, so it's exactly as fresh as `heartbeatStopped` always was, just
computing the right thing. `GET /nodes` now returns a third field,
`heartbeatStale: "ok" | "warning" | "error"`, alongside the
still-present `heartbeatStopped` (kept - it's real info, "is
monitoring paused", just not what a row's error state should be keyed
on).

`NodesList.jsx`'s `isError` is now `node.heartbeatStale === 'error'`.
Deliberately not also coloring the row `warning` for the `"warning"`
tier (unlike Processes, which does use its own warning color) - kept
to the simpler two-state Devices/Nodes precedent (danger/info/ok, no
warning) already established in section 56, matching what
`DevicesList.jsx`'s own `isOverdue` does today. The `heartbeatStale`
field itself does carry the warning tier if a future pass wants to
surface it.

**Second bug in the same table, found while reading `NodesList.jsx`
end to end for this fix**: it had no polling interval at all - only a
mount-time fetch, unlike `DevicesList.jsx` (`DEVICES_POLL_MS`) and
`ProcessesList.jsx`. Even with the field fixed, the table would only
ever reflect a live disconnect on next navigation/reload. Added
`NODES_POLL_MS = 10000` with the same plain `setInterval(reloadNodes,
...)` idiom as `DevicesList.jsx`.

Verified live in rasbora-aquarium with the node still physically
unplugged: `GET /nodes` returned `heartbeatStale: "error"` for "Main
node control" (`heartbeatLastSeenAt` ~20 minutes stale), and the Nodes
page rendered it with a red "Error" badge and `danger` row, "Last
heartbeat: 20 minutes ago" - no manual reload needed once the poll
fires. `apps/device-service`'s own CAN transport still has the
non-expiring last-frame cache described in the diagnosis for this same
investigation (Devices' `isOverdue` still gets fooled into looking
"fresh" on every on-demand EdgeX read) - out of scope for this pass,
deferred as a separate, larger fix (Go changes in
`apps/device-service/internal/transport/can/bus.go`, needs a
configurable max-frame-age, would touch every CAN device's read path).

## 59. CAN transport reports a frame's true receipt time, not read time - fixes Devices' staleness check at the root

2026-08-15, picking up §58's deferred item. The actual fix turned out
smaller than anticipated there: no new config value (no "max frame
age" threshold) was needed at all.

**Root cause, precisely**: `busConn.Latest()` (`bus.go`) has always
correctly never expired its per-arbitration-ID cache - a physical node
may legitimately go long stretches between broadcasting a given
signal, so that part was never wrong. The actual bug was one layer up,
in `transport.go`'s `Read()`: it built every `CommandValue` with
`sdkModels.NewCommandValue(...)`, which the EdgeX SDK stamps with
`Origin: time.Now()` - i.e. "when this value was read", not "when
this value was last true". A cached-but-ancient frame therefore always
produced a brand-new, current-looking `Reading.origin` on every
on-demand read, which `devices.ts` already faithfully carries through
as `readingOrigin` (section 53) - and `DevicesList.jsx`'s own
`isOverdue` (section 53/56) is a correct, honest diff against that
timestamp. The staleness *check* was never broken; the timestamp *fed*
into it was a lie.

**Fix**: `bus.go`'s cache now stores `cachedFrame{frame, receivedAt}`
per arbitration ID (`receivedAt` set once, in `readLoop`, when the
frame actually arrives). `Latest()`'s signature grew a third return
value, `time.Time`. `transport.go`'s `Read()` now calls
`sdkModels.NewCommandValueWithOrigin(name, type, value,
receivedAt.UnixNano())` - the SDK constructor that lets a driver
report a reading's *true* origin instead of defaulting to now (found
by fetching the SDK's own `pkg/models/commandvalue.go` source for
`v4.0.2`, the version pinned in `go.mod`). `Write()`'s own unrelated
`Latest()` call (merging existing byte layout before sending a frame)
just ignores the new time value - staleness is meaningless there.

Net effect: once a physical node goes silent, every read of one of its
devices now reports the age it actually has - no code changes needed
in `apps/api` or `apps/ui` at all, since `isOverdue` was already
correct and just needed an honest input. Verified: `go build` (via
the actual Dockerfile build stage - no local Go toolchain available on
this host) and a manual `gofmt -l`/`go vet` pass both clean;
`rasbora-aquarium-device-service` rebuilt and restarted.

**Known gap, found while trying to verify this live against the still-
unplugged control-node**: restarting `device-service` empties
`bus.go`'s in-memory cache (it was never meant to survive a restart),
so the two real physical resources on that node
(`control-node-heartbeat`, `control-node-pulse`) came back with no
cached frame at all (`ok=false`, the pre-existing "no data received
yet" error path - unrelated to and unaffected by this fix) rather than
demonstrably showing an old, honestly-aged timestamp. Confirming the
full effect end-to-end needs the node reconnected briefly (to seed one
cached frame) and then disconnected again, without an intervening
device-service restart - not done this session.

**Separate, pre-existing gap noticed along the way, not fixed here**:
neither of those two devices (nor most of this node's other devices,
which are `backend: "virtual"` anyway, e.g. Temperature/Humidity/LEDs
- this control-node only has two real physically-wired CAN resources,
consistent with the "partial physical network" design, AGENTS_TO_DO.md
2026-08-09/10) has `data_logger_control.periodSeconds` set - it's
`null` on every one of them. `DevicesList.jsx`'s `maxAgeMs` requires
`periodSeconds` to be non-null (section 53), so `isOverdue` stays
structurally `false` for these devices regardless of how honest
`readingOrigin` now is. This fix makes the *input* correct; actually
seeing a device row turn red still needs `periodSeconds` configured
per-device (via the existing Data Logger settings, already wired up -
no code gap), which nobody has done yet for this node's own devices.

## 60. Devices list: per-row value/timestamp is now polled, not fetched once - a live-verified §59 follow-up

2026-08-15, same day, closing the loop on §59's own live-verification
gap. `periodSeconds` was set live for `control-node-heartbeat`/
`control-node-pulse` (AGENTS_TO_DO.md) so the user could actually watch
§59's fix react to a real disconnect/reconnect. Two more real bugs
turned up in the process, both found by the user testing live and both
fixed the same session:

**Bug 1 - a row that went Error never came back to OK.** Each
`DeviceRow` (`DevicesList.jsx`) fetches its own value/`readingOrigin`
via `api.getDevice(device.id)` in a `useEffect` keyed only on
`[device.id]` - mount-once, never on an interval, unlike the list-level
`DEVICES_POLL_MS` poll (section 56) which only refreshes the *list*
(name/type/node/etc), not each row's own value. This was harmless
before section 59 - `readingOrigin` was always "now" anyway regardless
of true freshness, so a row's own staleness could never meaningfully
persist either way. Once section 59 made `readingOrigin` honest, the
gap became real: a row that happened to cross its overdue threshold
after mount would stay red forever, since nothing ever fetched a newer
value/timestamp for it again - confirmed live: the user reconnected a
node after its device row had gone red, and it stayed red. Fixed by
giving each row's own fetch the same `DEVICES_POLL_MS` interval as the
list poll, re-fetching (not just fetching once) `api.getDevice`.

**Bug 2 - the same row then flickered Error/OK/Error/OK while
connected, rather than settling.** Root cause was the periodSeconds
value chosen when configuring these two devices live, not a code bug:
`periodSeconds=1, error.numberSkippedPeriods=2` (a 2s staleness
window) is tighter than `DEVICES_POLL_MS` itself (10s) - between polls,
`lastReadingAt` sits fixed while the ticking clock (`useNow`) keeps
advancing, so the row necessarily reads "overdue" for most of each 10s
window and only briefly recovers right after each poll lands. Not
something bug-1's fix could address - it's a threshold-vs-poll-cadence
mismatch, and would reproduce for any device configured with a
staleness window shorter than roughly 2x the poll interval. Fixed by
raising `error.numberSkippedPeriods` to 20 (a 20s window, comfortable
margin over the 10s poll) for both devices, live via the same
`PATCH /data-logger-controls/:deviceId` used originally - a config
correction, not a code change. General guidance for configuring any
device's Data Logger thresholds going forward: keep the effective
window (`periodSeconds x numberSkippedPeriods`) meaningfully larger
than `DEVICES_POLL_MS`, or the UI will flicker regardless of real
hardware health.

Verified live in rasbora-aquarium: `control-node-heartbeat` stayed
stably OK for 10+ seconds after the threshold fix, actively-incrementing
value visible the whole time.

`control-node-pulse` remains open, separately - it is fundamentally
write-only (Rasbora writes it to the node every tick, "proves
Rasbora is alive," not the reverse) and is never actually receivable
back off the bus (no `CAN_RAW_RECV_OWN_MSGS` on our own socket, and the
node's firmware doesn't echo it) - `bus.Latest()` for its arbitration
ID (`0x300`) is permanently empty, confirmed via continuous
`"no data received yet"` in `device-service`'s own logs regardless of
connection state. Its "OK"/checkmark in the UI reflects the Dual
Devices Model's own live-published *auto value* (`dualDevicesModel.ts`'s
`publishState`, whose own doc comment already says "not a
heartbeat/liveness signal") - i.e. what Rasbora is commanding, not a
confirmed physical read - refreshed every tick unconditionally,
regardless of bus state, so it can never structurally show stale. Not
a bug in today's fixes; a pre-existing, one-directional design
property of this specific resource. Proposed fix (a `writeOnly`
capability flag, mirroring the existing `readOnly` one, so `GET
/devices/:id` stops attempting - and logging - a read that can never
succeed, and the UI renders it distinctly rather than implying a
confirmed reading) - not yet actioned, awaiting the user's choice of
display treatment.

## 61. New `node` live WS domain - Nodes list is push-driven, not polled

2026-08-16. The user's own question, after living through §58/§60's
poll-cadence-vs-threshold class of bugs: "we already have an open
socket to the server - why not push a message when a node's state
changes, instead of re-polling?" Agreed, with one scoping note given
back before starting: a discrete write (simulated/group/name) maps
cleanly onto a push event, but a *passive* staleness transition (a
node going silent - nothing "happens" at the exact moment a threshold
is crossed) doesn't, unless something proactively evaluates and diffs
it. The orchestrator's own heartbeat-control process kind already does
exactly that every tick (section 28), so it was the natural place to
diff and notify from. Devices' own `isOverdue` stays poll-based for
now - it's computed client-side from `data_logger_control`, not
server-side like `heartbeatStale` (section 58), so doing this properly
there first needs moving that computation server-side - a separate,
larger piece of work, deliberately out of scope here.

**Wire protocol** (`apps/api/src/messaging.ts`): a third domain
alongside `device`/`process` (section 9), same RabbitMQ topic exchange
(`nexus.events`), routing key `node.<id>.updated`. This retires the
`node.<id>.heartbeat` shape section 9 reserved - a node was never
atomic-one-value the way a Device is, so there's no single "heartbeat"
event worth splitting out; one `updated` type carrying the whole
live-ish row (not a hand-picked field subset, same philosophy as
`device`'s own envelope) covers both a discrete write and a staleness-
tier change. `apps/messaging-gateway` needed **zero** changes - it
already relays every `nexus.events` message generically by routing-key
pattern match, domain-agnostic by design (confirmed: no shared domain
enum exists anywhere in this codebase, `domain` is just a string
literal duplicated per file, same as `device`/`process` already are).
No new snapshot cache either (unlike `device`'s `state:*`) - NodesList.
jsx always does its own initial `GET /nodes` REST fetch on mount, so
the socket is only ever needed for *subsequent* live updates.

**Publish side** (`apps/api/src/routes/nodes.ts`): a `publishNodeState`
helper (whole `withLiveHeartbeat` row as `value`) called from all three
mutating routes (`PATCH /:id/group`, `/:id/simulated`, `/:id/name`) -
each already had the fresh row in hand for its own HTTP response, so
this is just one extra call, not a new query. New `POST /nodes/state/
broadcast` (body: `{nodeIds, reason?}`) mirrors `POST /processes/
state/broadcast`'s own "forced" shape, scoped to specific ids rather
than the whole fleet - this is what the orchestrator calls for the
passive case below.

**The passive-transition half** (`apps/orchestrator/src/processes/
heartbeatControl.ts`): a new module-level `Map<number, StalenessLevel>`
(`lastNodeStaleness`, in-memory only, resets cleanly on restart - same
defensive stance as `controlNode.ts`'s own `lastHeartbeat` map) tracks
each node's `heartbeatStale` (now also added to `apiClient.ts`'s
`NodeRecord` type, reusing the value `GET /nodes` already computes -
not a third re-derivation of the same threshold math) from the
previous tick. `notifyStalenessChanges()` runs every tick right after
`evaluate()`, diffs, and calls `apiClient.broadcastNodeState()` only
for ids that actually changed (an empty list skips the HTTP call
entirely - most ticks, nothing changed).

**Frontend** (`apps/ui/src/api/useLiveNode.js`, new): `useNodesLiveState()`
- a fleet-wide `{[id]: value}` overlay map, mirroring `useDeviceLiveState`'s
internals but shaped for `NodesList.jsx`'s flat-array rendering (no
per-row component to subscribe individually the way `DevicesList.jsx`'s
`DeviceRow` does). `NodesList.jsx` spreads `liveNodes[node.id]` over
each row before filtering/pagination; the old `NODES_POLL_MS` interval
is gone entirely. One addition beyond pure push: a reconnect-triggered
one-shot `reloadNodes()` (via `useLiveConnectionStatus()`, skipping the
initial `false -> true` on mount) - a dropped WebSocket connection by
definition can't have delivered whatever happened while it was down,
and nothing else would ever correct that without a manual page reload.

**Verified live**, both directions, in rasbora-aquarium with two
browser tabs open on Nodes:
- Discrete write: toggled `simulated` in tab A, tab B's row (Status
  badge + Switch) updated instantly with no reload - tab B never wrote
  anything itself, so this could only have come from the live push.
- Passive transition: rather than needing the physical node
  disconnected again, forced it via `PATCH /heartbeat-controls/node/2`
  (`error.numberSkippedTicks: 0`, tripping "error" on literally the
  next tick regardless of real connectivity) - the open tab flipped to
  red "Error" within ~1s with zero interaction on that tab at all.
  Restored the threshold afterward and watched it flip back to green
  "OK" live the same way - confirms the orchestrator's tick-diff
  correctly detects a transition in *either* direction, not just
  worsening.

## 62. Devices' `isOverdue` moved server-side, same push mechanism as §61 - with a genuinely harder passive case

2026-08-16, same day. §61's own closing line ("Devices' own `isOverdue`
stays poll-based - it's computed client-side... doing this properly
there first needs moving that computation server-side") became today's
task. The parallel to Nodes held for the *discrete* case but broke
down for the *passive* one, in a way worth recording precisely, since
it changed the shape of the fix partway through.

**Server-side computation**: `dataLoggerControl.ts` gained
`computeOverdue(config, readingOriginMs, nowMs)` - a pure function,
identical math to what `DevicesList.jsx` used to run client-side
(`periodSeconds x error.numberSkippedPeriods` vs. `now - readingOrigin`),
just the one place both `GET /devices/:id` and `POST /devices/:id/log`
now call it from. `DeviceEventEnvelope` (`messaging.ts`) grew optional
`isOverdue`/`expiresAt` fields, riding the *existing* `device` domain -
no new domain needed here, unlike `node`.

**Where it diverges from Nodes - the passive case has no existing
evaluator to piggyback on.** Nodes already had Heartbeating Control
running every tick across every node, for free. Devices have nothing
equivalent for "is this sensor's last reading still fresh" - the only
things that ever read a device's live value are an on-demand `GET
/devices/:id` (a UI page view) and Data Logger's own periodic
write-cadence read (`writeEnabled` devices only). Once
`DevicesList.jsx`'s per-row poll (section 60) was removed on the
assumption "isOverdue is server-computed and live-pushed now, no poll
needed" - true only if *something* keeps re-evaluating it - a real gap
appeared: `control-node-heartbeat` (this session's own real physical
test device, `writeEnabled: false` by design - periodSeconds is set
purely for live staleness detection, not history logging) had nothing
left to re-read it at all. Found by re-deriving the theory before
touching code, not live this time - but it would have reproduced the
exact "frozen forever" class of bug section 60 fixed, just in the
opposite place.

**Fix: `dataLogger.ts`'s loop no longer skips `!writeEnabled` devices
entirely.** `listDataLoggerControls()`'s own query was never
`writeEnabled`-scoped to begin with (only `readOnly`) - the gate was
purely in the orchestrator's own loop. Split the loop: `writeEnabled`
devices keep their exact existing behavior (`maybeLog`, then WEM if
configured); `!writeEnabled` devices instead get a new `maybeTouch` -
same due/cadence bookkeeping as `maybeLog` (in-memory `Map`, resets on
restart), but calls `apiClient.getDevice(id)` (already existed) purely
to trigger `GET /devices/:id`'s own read-and-publish, no history write,
no WEM (that alert is specifically "logging is overdue," meaningless
for a device that was deliberately configured not to log). One
additional wrinkle caught before it shipped: the existing
`periodSeconds <= TICK_SECONDS && !tickLoggingEnabled` guard (built to
stop *write* spam at tick resolution) was also silently blocking
`maybeTouch` - a read, not a write, so that guard doesn't apply to it
at all; moved it to only gate the `writeEnabled` branch.

**Second thing caught before shipping, not live this time either: the
publish was originally gated on "did `isOverdue` itself change"** (a
Redis-cached last-known value, diffed each call) - deliberately mirroring
section 61's own diff-before-publish precedent to avoid "needless"
traffic. This quietly broke live *value* updates for the overwhelmingly
common healthy case: a device whose `isOverdue` never changes at all
would never publish anything after its own initial mount fetch, even
though the value was being read fresh every `periodSeconds` via
`maybeTouch`/`maybeLog` the whole time. Removed the diff/cache
entirely (`getLastKnownOverdue`/`setLastKnownOverdue`, both now
deleted) - `publishDeviceReading` (renamed from `publishOverdueIfChanged`
to reflect this) now publishes unconditionally on every call. Not
excessive: every caller (a page's own one-time mount fetch, Data
Logger's `periodSeconds`-paced touch/write) is already naturally
rate-limited to roughly that cadence - nothing calls this every tick.

**`DevicesList.jsx`**: dropped the client-side `dlc`/`maxAgeMs`
computation entirely; `isOverdue`/`expiresAt` now come from
`live.isOverdue ?? fetched?.isOverdue ?? false` (same live-over-fetched
precedence `value`/`lastReadingAt` already used). `useNow()` is kept,
now purely to force a re-render each second so the "Last reading"/
"Expires" relative-time text keeps visually ticking - it no longer
feeds the overdue computation itself. The per-row poll from section 60
is gone (superseded, not merely redundant, by this).

**Verified live**, node genuinely disconnected/reconnected (not a
synthetic threshold trick this time, precisely because the touch
cadence and the threshold interact - see below):
- `control-node-heartbeat`'s displayed value kept advancing
  (18438 -> 18451) purely from live pushes, no poll, no reload -
  confirms the diff-removal fix.
- Node physically disconnected: row flipped to red "Error" live,
  value frozen at its last real reading (18481) - confirms a genuinely
  silent device is detected, not just a config trick.
- Node reconnected: row flipped back to green "OK" live, value resumed
  advancing (18539) - confirms recovery, both directions, matching
  section 61's own Nodes verification.

**A test-methodology note worth keeping**: an early attempt to force a
transition via `error.numberSkippedPeriods: 0` silently no-opped -
`0` is falsy in JS, and `computeOverdue`'s own truthy-chain (faithfully
copied from the original client code) treats a falsy
`numberSkippedPeriods` as "not configured," same as `null`. Pre-existing,
not introduced today, and not worth a special case for a threshold that
never makes practical sense at exactly zero - just something to
remember when hand-testing this specific config shape again. A second
attempt (`numberSkippedPeriods: 1`, `periodSeconds: 1`) revealed a
different, more interesting effect: when the threshold window and the
touch cadence are the *same* size, the touch keeps arriving just
before the deadline, so it never trips at all under real operation -
which is actually correct/desirable, not a bug (a device being read
right on schedule shouldn't ever appear overdue) - but means forcing a
clean demonstration needs either a threshold with real margin over the
touch cadence (as section 59's own "keep the window notably larger
than the polling/touch interval" lesson already established) or, as
done here, genuine silence.

**Deliberately not done**: `control-node-pulse` (write-only, never
receivable off the bus - section 59/60's own writeup) still has no
`isOverdue` producer and never will via this mechanism - `readingOrigin`
stays permanently `null` for it regardless of how often anything reads
it, so `computeOverdue` correctly and permanently returns `false`. This
was flagged to the user separately as its own open question (server-
side display treatment for a write-only resource), not addressed here.

## 63. Header Simulation badge, Nodes/Devices status filters, Heartbeating Control panel polish

2026-08-16, same day, three independent, smaller requests batched into
one pass.

**Header blinking "Simulation" badge** (`AppHeader.jsx`, left of
`SystemTickIndicator`) - visible whenever `useAnyNodeSimulated()`
(`useLiveNode.js`, new) is true. That hook does its own one-time `GET
/nodes` fetch layered with the existing `useNodesLiveState()` overlay -
since the header mounts app-wide and the underlying WebSocket
connection is shared regardless of which page is open, a `simulated`
toggle on the Nodes page updates this badge immediately even though
the header component has nothing to do with that page. Reuses the
existing `.wem-blink-ring` CSS animation (`NotificationCenter.jsx`'s
own warning/error icons) rather than inventing a second blink
mechanism.
Blinks only in production (2026-09-25): with `NODE_ENV=development`
simulation is the normal working state, so the badge shows steady.
The UI is a static bundle, so `NODE_ENV` reaches it only as the
`VITE_NODE_ENV` build arg (docker-compose passes `${NODE_ENV:-
production}`, same plumbing as `VITE_PROJECT_NAME`), read by
`src/appEnv.js` (`IS_PRODUCTION`); unset counts as production. Changing
`NODE_ENV` therefore needs a UI rebuild, not just a restart.
Three modes since 2026-11-10: `SIMULATION_BADGE` = `hide` / `show`
(steady) / `blink` (the `VITE_SIMULATION_BADGE` build arg, read by
`appEnv.js` `SIMULATION_BADGE`); empty keeps the default above.

**The theme by default (2026-12-01)** - `DEFAULT_THEME` = `auto` (the
system's, the default) / `light` / `dark` (the `VITE_DEFAULT_THEME` build
arg, `appEnv.js` `DEFAULT_THEME`; the demo site - `dark`). It applies until
the person picks a theme in a theme menu - that choice is kept in its own key
(`src/theme.js` `rasbora.theme.chosen`; CoreUI's key alone cannot tell a
choice from the system's preference - its hook writes it on every start) and
wins; `?theme=` wins over both. `index.html` applies it before the first
paint (no flash of the other theme).

**The footer (2026-10-31)** - on the left the installation's name
(`VITE_PROJECT_NAME` from `PROJECT_NAME`, e.g. "Rasbora Demo" or a
client's site) with the current year; on the right always "Powered by
Rasbora" - the product, the same in every installation (the old
"EdgeCore Runtime" name is gone).

**The brand and the project's website (2026-11-01)** - the logo is the
Rasbora mark ("Nexus node", the same as rasbora.org), rendered in
3D: `components/BrandMark.jsx` - one image (`assets/brand/mark-3d.png`, since
2026-11-12: the yellow hub, three blue nodes, white connectors - reads on a
light and a dark ground alike; rendered by iot `images/dashboard/v2/
make_folder_renders.py` scene `logo-single`). The favicon (`public/
favicon.svg`, `.ico`, `assets/img/favicon.png`) - the same mark. Optional `VITE_HOME_URL` /
`VITE_HOME_LANGS` build args (from `HOME_URL` / `HOME_LANGS` in the
project's `.env`; `src/homeSite.js`): set - the brand links to that site
in the interface's language (`<url><lang>/` when the language is in
HOME_LANGS, else the root), same tab, and the user menu gets a link with
the site's host (the way back on a phone, where the sidebar is hidden);
unset - the brand goes to the app's start, as before. The demo sets them
to rasbora.org (`uk,de,es`).

**The link preview (2026-12-22)** - optional `VITE_LINK_PREVIEW_TITLE` /
`_DESCRIPTION` / `_URL` / `_IMAGE` build args (`apps/ui/Dockerfile`; the
image an absolute URL): `vite.config.mjs`'s `linkPreview` plugin writes
`og:*` and `twitter:*` meta tags into `index.html` at build time - a
messenger or LinkedIn reads only the static HTML, never the running app.
None set - no tags. The demo sets them (its picture served by the site).

**Nodes/Devices status filter** - a new leftmost filter dropdown (OK/
Error/Simulation), filtering by the exact same `rowColor` value each
table already computes for its own row - factored into a shared
`nodeRowColor(node)`/`deviceRowColor(device)` function in each file so
the filter and the row's own background can never drift apart (same
"derive from one source" principle `RowStatusBadge` itself already
established, section 56).

Devices needed more than Nodes here too, in a smaller echo of section
62's own finding: `NodesList.jsx` already computes every row's status
in one flat array up front, so filtering by it was trivial. `isOverdue`
in `DevicesList.jsx`, by contrast, is only known *inside* each
`DeviceRow` after its own async mount fetch - the parent has no
visibility into it, and pagination/filtering happen at the parent
level, before any row for an unfiltered page has even mounted (a
circular dependency: what's filtered determines what renders, but what
renders is what determines the filter's own input). Fixed by having
`GET /devices` (list route) include a per-device `isOverdue`, sourced
from a new write-only Redis snapshot (`dataLoggerControl.ts`'s
`setOverdueSnapshot`/`getOverdueSnapshots`) that `publishDeviceReading`
(section 62) now also writes on every read, batch-read via one Redis
`MGET` for the whole list rather than N round-trips. This is
necessarily a *snapshot* (refreshes only as often as something reads
that specific device - a mount fetch, Data Logger's own touch), not
live - the filter itself only re-runs when the list-level poll
(`DEVICES_POLL_MS`) refreshes `GET /devices`, same cadence the
cross-tab `simulated`-convergence poll already used. Each `DeviceRow`'s
own rendered color still uses its own live-updated `isOverdue`
(unchanged from section 62) - marginally fresher than the filter's own
input, the two agree within one read/poll interval of each other.

**Heartbeating Control panel** (`HeartbeatControlPanel.jsx`) - three
asks: a status filter (OK vs "Warning or Error", one combined option
per the user's own framing - "quick search for problem entities", not
separate Warning/Error options), a leading icon column, and row
background coloring for a problem entity. All three needed a
*computed* per-row staleness the panel's own `GET /heartbeat-controls`
never returned before today - `heartbeatControl.ts`'s `listEntities`
only ever returned the *config* (thresholds), never whether an entity
is *currently* stale by them.

Generalized `nodeHeartbeatStaleness` (section 58) into a shared
`computeStaleness(config, stopped, lastSeenAt)` - node's own
`simulated` skip is now a thin wrapper around it
(`nodeHeartbeatStaleness` itself unchanged from nodes.ts's point of
view). `listEntities` now also joins `library_items` (by `(kind,
type_name)`, the same key `routes/devices.ts`/`routes/library.ts`'s
own `usedTypeNames()` already join on per entity type -
`processes.kind`, `devices.type`, `nodes.type`) for the icon, and
computes `staleness` per row using whatever `lastSeenAt`/`stopped`/
`simulated` (node only, `false` literal for process/device in the
query) it already had to fetch anyway - no new Redis reads, this was
already request-time/live, same as `GET /nodes`'s own `heartbeatStale`
(section 58). Devices always resolve to `"ok"` here (no real heartbeat
producer, `lastSeenAt` always `null` for that type - unchanged,
long-standing limitation, not addressed today) - correct, not a gap
introduced by this pass.

Frontend: `entityRowColor(entry)` (error -> danger, warning -> warning,
no simulation tier - this panel spans three entity types and only
staleness is a concept shared by all of them) drives both the new
leading icon-column `<CTableRow color=...>` and the status filter,
same "one source" principle as the Nodes/Devices filters above.

**Verified live** in rasbora-aquarium: toggled a node's `simulated`
switch in one tab, watched the header badge appear/blink and
disappear live in the same tab with no reload; the Nodes/Devices
status filters correctly isolated the simulated node / correctly
returned "no devices" for a Devices Error filter when nothing was
actually overdue; the Heartbeating Control panel's own "Warning or
Error" filter, after a page reload to force a fresh `GET /heartbeat-
controls`, correctly surfaced "Main node control" - the physical node
had genuinely gone silent for about a minute during this same testing
session (not a synthetic condition) - with its row highlighted red and
its own entity icon showing, consistent with what the Nodes page
itself showed for the same node at the same moment.

**Follow-up, same day**: the user hit exactly the "needs a page reload"
symptom this section's own verification note above had already run
into and shrugged off as coincidental timing - it wasn't. Root cause:
`HeartbeatControlPanel.jsx` fetches `GET /heartbeat-controls` exactly
once, on mount, and never again - no poll, no live subscription, not
even the list-level polls `NodesList.jsx`/`DevicesList.jsx` already
have. An entity going stale *after* that one fetch doesn't just render
unhighlighted - it's genuinely absent from `entries`, so the new status
filter (which runs against that same stale array) correctly reports
"no entities match" even while a real problem exists, and looks broken
until a manual reload forces a fresh fetch. This panel was never given
any refresh mechanism at all when it was first built (section 28) -
today's filter/icon/highlight work just made the pre-existing gap
externally visible for the first time.

Fixed with the same `HEARTBEAT_CONTROLS_POLL_MS = 10000` precedent as
`DevicesList.jsx`/the old `NodesList.jsx` poll - not migrated to a live
push mechanism (this panel spans three entity types across three
different domains, a bigger unification than this fix warranted).
Also added a manual reload button (`cilReload`, the same
`IconButton`/`ariaLabel="Reload"` idiom already used identically in
`CommandLogsTab.jsx`/`ProcessMessageLogsTab.jsx`/`DeviceLogsTab.jsx`),
placed left of Reset Filters per the user's own request - useful
regardless of the poll, for forcing a fresh read on demand.

Verified live: forced node 2's thresholds to an effectively-infinite
value via `PATCH /heartbeat-controls/node/2` (making it resolve to
"ok"), watched the same already-open, already-filtered ("Warning or
Error") tab for 10s with **no reload** - the row disappeared and the
entity count dropped on its own once the poll fired, confirming this
wasn't just "worked because the page happened to be freshly mounted."
Restored the original thresholds afterward; the reload button was
also exercised directly.

## 64. Devices expand row - CSS Grid replaces the fixed-flex-basis layout, compacted

2026-08-16. The user asked to make the expand row's two key/value
tables (`DevicesList.jsx`'s `KeyValueTable`/`DeviceDetailRow`, section
53) more compact and fix a "large right-side margin" on the right
table.

Root cause of the margin: section 53's own layout used
`flex: '0 1 420px'` on each table's wrapper - a fixed flex-basis,
chosen at the time specifically to stop a 100%-wide Bootstrap table
from forcing its sibling onto its own line. That fix worked but
over-corrected two ways at once: it capped BOTH tables at 420px even
when the page had far more room, and it reserved the full 420px even
when a table's own content was much narrower - so the right table's
own wide values (`Capabilities`/`Data Logger`/`Heartbeat Control`
JSON) wrapped awkwardly into a ~270px column while a large blank
margin sat unused past both tables entirely.

Replaced the flexbox layout with CSS Grid:
`gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))'` on the
row's own wrapper, `w-auto` removed from each `CTable` (default
Bootstrap `width: 100%` now applies *within* its own grid column,
which can't force a sibling column to shrink the way a flex sibling
could). Two columns share the row when there's room for two
>=320px tracks, otherwise it falls back to one column per row - same
graceful degradation the old flex-wrap aimed for, without the fixed-
width guess.

Compactness: row padding tightened from `py-1` (0.25rem top/bottom via
Bootstrap's own spacing scale) to an explicit `0.125rem` via inline
style (finer-grained than the closest Bootstrap utility step allows),
`small` className added to the table itself for smaller text (CoreUI's
`<CTable small>` *prop* only reduces padding via Bootstrap 5's own
`.table-sm`, which does not touch font size at all - the separate
`small` *CSS* class, already used identically for `NodeDetailRow`'s
own JSON dump in `NodesList.jsx`, is what actually shrinks the font).

Title style: `title` was a real prop since section 53 but never
actually rendered - an earlier direct edit had removed just the
render while leaving the prop itself in place. Given the two tables
now sit in independent grid columns with no visible separator between
them, added a compact treatment - small, uppercase,
`text-body-secondary`, letter-spaced - specifically to answer "can
change title style" by giving the titles an actual style for the
first time, not simply restoring the old (removed) plain-text one.

Verified live in rasbora-aquarium: expanded a device row with rich
JSON fields (Buzzer 1/active-buzzer) - `Capabilities`/`Data Logger`/
`Heartbeat Control` now wrap at their own column's real width instead
of a narrow fixed one, the "VALUE"/"DEVICE" titles render, rows are
visibly tighter, and no blank margin remains past the right table's
own content.

## 65. DevicesList's last poll retired - metadata changes now push over the `device` domain too

2026-08-23. Closes the one deferred item sections 62/63 both explicitly
flagged and left alone: `DevicesList.jsx`'s own `DEVICES_POLL_MS` list-
level `GET /devices` poll (10s), kept specifically because no live event
existed yet for a node's `simulated`/rename reaching Devices, or for a
device's own rename/Device Group/Node reassignment/capabilities edit
made in a different tab. The user noticed the poll was still firing (a
DevTools Network tab observation, not a guess) and asked directly
whether it was still needed, in the same conversation where a physical
CAN reconnect turned out to have exposed just how sluggish Devices'
reaction actually was compared to Nodes.

**Two distinct things were making Devices "slower than Nodes" that day,
worth keeping separate**: (1) `control-node-heartbeat`'s own
`data_logger_control` error window (20s, section 62's own deliberate
choice to stay clear of the touch-cadence race) is genuinely wider than
Nodes' 10-tick/10s threshold - a config difference, not fixed here; (2)
the list-level poll itself, which this section retires.

**`messaging.ts`**: `DeviceEventEnvelope.value` became optional, and a
new optional `metadata` field added - carries the whole `GET /devices`
list-row shape (not a hand-picked subset, same philosophy as
`NodeEventEnvelope.value`), present only for a registry/metadata change,
never together with a real reading. Keeping the two on separate fields
(rather than overloading `value` for both purposes) was deliberate:
`useDeviceLiveState`'s reducer previously overwrote `value`/`mode`/etc.
unconditionally on *every* event for a device, so a metadata-only event
publishing under `value` would have silently clobbered the last known
live reading with `undefined`. Fixed the reducer itself to only touch
the reading fields when `'value' in event`, metadata fields only when
`event.metadata !== undefined` - a metadata event and a reading event
now can't step on each other regardless of which arrives first.

**`routes/devices.ts`**: new `publishDeviceMetadata(deviceId, source)`,
called after each of the five metadata-mutating routes (Device Group
membership, Node assignment, simulated toggle, rename, capabilities) -
mirrors `publishDeviceReading`'s own shape, reusing `findDeviceListRow`
each route already computes for its own HTTP response rather than a
second query.

**Frontend**: new `useDevicesMetadataLiveState()` (`useLiveDevice.js`,
fleet-wide `{[id]: row}`, mirrors `useNodesLiveState`'s own shape - a
per-id selector like `useDeviceLiveState` isn't the right shape for
`DevicesList.jsx`, which renders from one flat array, not a per-row
subscribing component). `DevicesList.jsx` now merges two live sources
into its own `devices` array before filtering/rendering: this metadata
overlay (patches a device's own row on any registry change, anywhere),
and the *existing* `node` domain (`useNodesLiveState`, section 61) for
`node_name`/`node_simulated` - a node's own rename/simulated toggle
reaching every device attached to it, without Devices needing its own
copy of that logic. `DEVICES_POLL_MS`/its `setInterval` are gone
entirely, replaced by the same reconnect-triggered one-shot refetch
pattern `NodesList.jsx` already established (a dropped-then-restored
WebSocket connection can't have delivered anything while down; nothing
else still needs a recurring timer).

**A red herring during verification, not a code bug**: after deploying,
`GET /devices` was still observed firing every ~10s in the API's own
request log. Confirmed via elimination (closed every automation-
controlled tab entirely - the poll kept firing) that this was the
user's *own*, separate browser tab still running the pre-rebuild
cached bundle (confirmed by grepping the freshly-built container's
served JS for `DEVICES_POLL_MS` - genuinely absent). A hard reload
(Ctrl+Shift+R) on that tab was the actual fix, not a code change.

**Verified live** in rasbora-aquarium with two fresh tabs (guaranteed
non-cached bundle): renamed a device via a direct authenticated
`fetch()` call (bypassing a UI click that silently failed to submit)
and watched the second tab's row update instantly, no reload; toggled
`Main node control`'s own `simulated` flag the same way and watched
every device attached to it - and the header's own Simulation badge -
flip live across the whole list simultaneously, also with zero polling
in either direction.

## 66. New "weather-node" node type - CORE Library + firmware scaffold, first Device with no EdgeX backend at all

> **Current state (2026-10-19):** the `weather-control` process kind is a
> whole public CORE Library package - `devices/processes/weather-control/`
> (`process.ts`, `ui/` - panel, Zones section, `lightLevels.js`, the
> Dashboard component `weatherControl.panel` with its avatar, `register.js`;
> `docs/README.md`, `library.json`), loaded like every Library process kind
> (section 82). The runner moved there from the aquarium project, the UI
> from `apps/ui/src/views/processes/`. The Aquarium, Energy Field and
> Heating packages depend on it; a project seeds only its instance. Paths
> below are the history. Since 2026-10-19 also: the forecast (`api.ts` -
> Open-Meteo for `config.forecast`, stored in `weather_forecasts`
> (migration 078), the last good one kept on a failed fetch, `GET
> /weather-control/:processId/forecast`, AI tool `weather.forecast`;
> `.env` `OPEN_METEO_URL`, API config `services`, plugin context
> `services`), a simulated node following the forecast, the wind-speed
> and rain device types (`devices/standalone/sensor/`), the Settings
> "Configuration" tab (zones + forecast + simulation). Package routes
> `/<kind>/:processId/...` are scoped to that process by the access guard
> (`entityOf`). Since 2026-10-30 the Dashboard component is the user's
> weather scene (`ui/WeatherScene.jsx` - the warnings, now and the sun's day,
> the tiles, the widgets, the next 24 hours, the days with the PV's sun and
> the heating's degree-days; config `scene` - its thresholds), the process
> row keeps the engineer's panel. Details - the package's `docs/README.md`.

2026-08-23. `Node Weather Control.txt` (AGENTS_TO_DO.md) - components
ordered, not yet in hand; this section is the CORE-side software prep
done ahead of hardware arrival, same "build simulated first, wire to
real CAN later" order `control-node` itself followed.

**Hardware -> Devices mapping, settled up front**: three physical
sensors, four raw logical readings, plus one computed one - AHT20
(temperature + humidity, two atomic Devices, same "one I2C chip, two
Device rows" precedent `control-node`'s own `../humidity` contract
already established), BMP280 (pressure only - its own temperature output
read and discarded, AHT20 already covers that), a photoresistor (raw,
uncalibrated ADC count). A `weather-control` process derives a 6-level
categorical light-level (`very-sunny`/`sunny`/`medium`/`overcast`/
`dusk`/`dark`) from the raw value every tick - **5 Devices total** on a
real instance, not 4: temperature, humidity, pressure, light (raw),
light-level (computed).

**New Library device types** (`devices/standalone/sensor/`):
`pressure` and `light` are ordinary readOnly sensor types, same shape as
`temperature`/`humidity` - nothing new architecturally. `light-level` is
the first Device type in this library with **no
`edgex-device-profile.yaml` at all** - no physical or virtual EdgeX
backend, deliberately. Two existing write paths were checked and both
rejected it: `PUT /devices/:id/auto` requires a resolvable EdgeX device
via `requireEdgeXDevice` and rejects `readOnly` devices outright; `PUT
/devices/:id/simulate` *also* requires a resolvable EdgeX device (it
writes the value out through EdgeX too, not just the `state:*` cache -
see its own `writeOrReject` call). Neither fits a value that was never
meant to have hardware behind it.

**New route, `PUT /devices/:id/reading`** (`routes/devices.ts`) -
skips EdgeX entirely, calls `dualDevicesModel.publishReading()` directly
(the same cache-refresh-and-publish primitive `.../simulate` already
used for its own side effects) after confirming the device exists and is
`readOnly`. Not logged via `logCommand` - a process re-asserting its own
computed reading every tick isn't a "command" worth auditing, any more
than an ordinary EdgeX-sourced sensor reading is. New orchestrator
`apiClient.setDeviceReading(deviceId, value)` calls it - the
`weather-control` process's own future runner (a target project's
`plugins/weather-control/process.ts`, not built yet - see below) will
use this the same way `control-node/process.ts` uses `setDeviceAuto` for
Pulse.

**New node type**, `devices/nodes/weather-node/` - `node.yaml`
(`supports:` temperature/humidity/pressure/light/light-level/heartbeat),
full firmware scaffold (`firmware/src/{config,env_sensor,
pressure_sensor,light_sensor,can_bus,main}.{h,cpp}`, PlatformIO project),
`docs/wiring.md`. Simpler than `control-node`'s own firmware - this
board has no watchdog/LED/buzzer/reset function at all, transmit-only
(no `canBusReceive()`), just three sensors read on their own intervals
plus a heartbeat, once/sec. New CAN ID block `0x310`-`0x31F` (deliberately
leaving `0x306`-`0x30F` free for `control-node`'s own future growth, in
case the two ever do share one physical bus - an open wiring question,
not a firmware one, see `wiring.md`'s own note on dedicated-segment vs.
shared-bus). AHT20 and BMP280 share one I2C1 bus at different fixed
addresses (`0x38`/`0x76`) - no second bus needed. Firmware is untested
(components not yet in hand), written by direct analogy with
`control-node`'s own AHT20 protocol code and STM32_CAN wrapper, same
`HAL_CAN_MODULE_ENABLED` build flag applied proactively (a known,
documented STM32_CAN + STM32duino requirement, not something to
rediscover).

**New UI** (`apps/ui/src/views/processes/`): `WeatherControlPanel.jsx`
(expandable-row detail, `KIND_PANELS['weather-control']`) - read-only
display of all five readings, no thresholds here (this process has none
of its own to edit). `WeatherZonesSection.jsx` - the zone-boundary
editor, registered in `ProcessSettingsModal.jsx`'s
`EXTRA_SETTINGS_SECTIONS['weather-control']` (the user's own "Config
процесу" placement, not the expandable panel) - horizontal diagram of
the 6 zones proportional to a 0-4095 raw range, a dashed marker at the
raw light Device's current live value, one boundary `NumericStepper` per
border between adjacent zones (min/max clamped against neighbor zones),
an "accept current value" button per boundary, and a color picker per
zone. Staged locally via a ref (`extraConfigRef`, generalized from what
used to be `AnnunciatorSlotsSection`'s own hardcoded `slotsRef` - a new
`EXTRA_CONFIG_FIELD` kind->field map lets `ProcessSettingsModal.jsx`'s
`handleSave` stay generic across both of these now, not just one),
committed to `process.config.zones` only when the modal's own Save runs
- Cancel/close discards it, matching the spec's explicit Save/Cancel
ask. Icons: `@coreui/icons` has no dedicated weather set -
`cilSun`/`cilBrightness`/`cilCloudy`/`cilCloud`/`cilContrast`/`cilMoon`
stand in (`lightLevels.js`); `cilBrightness`/`cilContrast` are generic
UI icons, not literal sun/dusk glyphs, worth a visual check once seen
live.

**Not done yet, deliberately** - same split `control-node`/
`ControlNodePanel.jsx` already established: the process *runner*
(`plugins/weather-control/process.ts`) and the real node instance seed
migration both belong in a target project, not core, and need a real
deployment decision (which project, own CAN segment or shared with
`control-node`) this session didn't settle.

**Follow-up, same day** - wired the real instance into
rasbora-aquarium (`migrations/002_seed_weather_node.sql`, `plugins/
weather-control/process.ts` mirroring `plugins/control-node/process.ts`'s
shape minus the Pulse/watchdog half this node type has none of,
`extra-res/devices/weather-node-devices.yaml`, `backend: virtual`
throughout - see that project's own AGENTS.md for the instance-level
writeup). 6 devices on the real instance, not 5 - heartbeat is a Device
too, same as `control-node`. Rebuilt and live-verified end to end
(`docker compose build` + `up -d` on api/orchestrator/device-service/ui,
then Dev Simulator -> Processes -> Weather Node's own panel and Settings
popup) - and two real bugs surfaced only by that live pass, both fixed
here in core, not worked around in the target project:

- `apps/device-service/internal/driver/codec.go`'s `coerceToValueType`
  had no `Uint16` case (only Bool/Int32/Uint32/Float32/Float64/String) -
  `light`'s Uint16 valueType fell through to the passthrough default,
  and EdgeX's own `NewCommandValue` rejected the raw YAML-decoded `int`
  it got instead. Added the missing case (`toInt64` too, for the
  write-then-read-back round trip - same reasoning already documented on
  its `int32` case for Int32/Uint32).
- `routes/devices.ts`'s `GET /devices/:id` turned out to have NO code
  path at all for a Device with no resolvable EdgeX name - `value` stayed
  hardcoded `null` forever, regardless of what `PUT /devices/:id/reading`
  had written into the `state:*` cache. This one was invisible from the
  write side alone (the route returned `200 {"status":"ok"}` correctly)
  and only surfaced reading the value back - a reminder that
  `publishReading()`'s own doc comment ("reach the state:* cache and
  nexus.events") was written with the *live push* consumer in mind, not
  the plain REST GET, which turned out to have its own entirely separate
  value-sourcing logic. Added `dualDevicesModel.getReading()` (reads back
  what `publishReading()` last wrote) and a new `else if
  (device.capabilities.readOnly)` branch in the route, parallel to the
  EdgeX branch above it.

Both fixed and live-verified before this follow-up was written: raw
light simulated to 3800 via the Dev Simulator, `weather-control`
classified it to `very-sunny` within one tick with zero manual
intervention, and both the WeatherControlPanel and WeatherZonesSection
(marker position, current-zone label, "Accept current value") rendered
correctly against that live value in the browser.

**Second follow-up, same day** - with no real firmware for 3-5 weeks
(components still in transit), `weather-node-01` had no way to ever send
a real heartbeat, so Heartbeating Control would eventually flag it stale
regardless of everything above working correctly. The platform's
existing fix for exactly this ("simulated" toggle on a Node,
`nodeHeartbeatStaleness`: `if (simulated) return "ok"`) turned out to be
unreachable for it: `PATCH /nodes/:id/simulated`'s own guard (`routes/
nodes.ts`, originally added for `control-node`'s partial-physical-network
feature) unconditionally required at least one device on the node to
have a simulated twin (`edgex_device_name_simulated`) before allowing
`simulated: true` - correct for a node with real hardware to redirect
away from, but weather-node has zero `backend: physical` devices at all
right now, so no twin could ever exist and the toggle was permanently
blocked with a 409.

Fixed by scoping the check to nodes that actually have a physical
device: `SELECT count(*) FILTER (WHERE backend = 'physical'), count(*)
FILTER (WHERE edgex_device_name_simulated IS NOT NULL) FROM devices
WHERE node_id = $1` - reject only when `physical_count > 0 AND
twin_count = 0`. `control-node`'s own toggle re-verified unchanged
afterward (it has 2 physical devices with no twin of their own, `pulse`/
`heartbeat`, but passes via its other 2 twinned devices, `led-green`/
`temperature` - same "some redirect happens somewhere on this node"
condition as before, not "every physical device needs its own twin").
`weather-node-01` toggled to `simulated: true` live afterward, confirmed
via the Nodes page (`Simulation` status pill, red toggle) and the
header's own blinking Simulation badge lighting up.

**Third follow-up, same day** - the user reported the Nodes page's own
switch could turn `weather-node-01`'s simulated mode OFF but not back
ON. Root cause: `NodesList.jsx`'s `Switch` disabled itself on
`!node.simulated && !node.has_simulated_twin` - `has_simulated_twin` was
the OLD, unfixed field (`EXISTS(... edgex_device_name_simulated IS NOT
NULL)`, still just "does any twin exist anywhere"), never updated when
the second follow-up above fixed the actual write-path guard. For a node
with zero physical devices this can never be true, so the switch stayed
permanently disabled for turning simulated ON, regardless of the PATCH
route itself now allowing it - the backend fix alone wasn't enough; the
frontend had its own, now-stale copy of the pre-fix rule guarding the
same decision.

Renamed the field to `can_enable_simulated` and gave it the exact same
`NOT EXISTS (physical device with no twin)` condition the PATCH guard
now uses - then simplified the PATCH handler itself to read
`node.can_enable_simulated` off the row `findNode` already returns
(`SELECT_NODE` computes it once) instead of running its own separate
count query, so there is now exactly one place this condition is
computed, not two that can drift apart again. `NodesList.jsx` updated to
match (`disabled`, `ariaLabel`). Live-verified via an actual UI click
this time (not the browser-console `fetch()` workaround the earlier
follow-ups used) - `weather-node-01`'s switch turned simulated ON
successfully, `Simulation` pill and header badge both lit up.

## 67. Devices expand row - a readOnly device's own simulated value is now editable in place, not just via Dev Simulator

2026-08-23. The user asked directly: with the simulated-value machinery
now working end to end for `weather-node-01`, could the expand row's
left "Value" table also let you edit a simulated device's value right
there, instead of needing the separate Dev Simulator page for the same
`PUT /devices/:id/simulate` write - "якщо це число - використовуємо
компоненту з кнопочками -input+" (their own name for `NumericStepper`),
with a per-device step, and - explicitly, since every other caller of
that component has a disabled display-only input - "Інпут в даному
випадку дозволений (not disabled)".

**`NumericStepper.jsx`**: new `editable` prop (default `false`, every
existing caller unaffected). When true, the input becomes a real typable
`CFormInput` - local `text` state, committed on blur or Enter (parses,
clamps to `[min, max]`, calls `onCommit` if the value actually changed).
Kept the render-time "sync `text` from a changed `value` prop" logic
*out* of a `useEffect` (`if (current !== syncedCurrent) { setSyncedCurrent(...); setText(...) }`
during render instead) - this codebase's stricter React Compiler-era
lint rules (`react-hooks/set-state-in-effect`) reject a plain setState
call inside an effect body, same class of rule `ProcessSettingsModal.jsx`
already has its own comments about. A second, unrelated lint error
(`react-hooks/immutability`) surfaced on the *pre-existing* `doStep`
function's own `runningValueRef.current = clamped` write purely from
`commitText` being declared nearby and also touching that ref - fixed by
not having `commitText` touch `runningValueRef` at all (it never needed
to: that ref only matters for a held-repeat's own running baseline, and
the existing `current`-tracking effect already re-syncs it once the
parent re-renders with the value `commitText`'s own `onCommit` produced).

**`DevicesList.jsx`**: new `SimulatedValueEditor` (own small component,
under the left "Value" `KeyValueTable`, only rendered when
`effectivelySimulated && device.capabilities?.readOnly && typeof value
=== 'number'` - the exact same class of device Dev Simulator's own
readOnly branch already targets, just reachable from this page too now).
Step is `device.capabilities?.step ?? 1` - `capabilities.step` was
already an existing per-device field (`DeviceCapabilities` interface,
`routes/devices.ts`; already read by DevSimulator's own `CustomSimulator`
branch for e.g. `light-regulator`'s slider) that the plain generic
`NumericStepper` path in DevSimulator never actually consulted (hardcoded
`step={0.5}` there regardless of device type) - this is the "personal
step" the user asked for, reusing that field rather than inventing a new
one. Write goes through the existing `api.simulateDevice()` (same route
DevSimulator uses) - no `reloadDevices()` afterward needed, since the
write already lands via the live `device` event `useDeviceLiveState`
subscribes to (every open tab, including this row's own, converges on
its own). Also fixed the left table's own "Value" row to read the same
live-overlaid `value` `DeviceRow` already computes for its collapsed-row
cell, instead of the one-time-fetch-only `fetched?.value` it used before
- those two could previously disagree indefinitely once any live event
arrived, which would have looked especially broken sitting directly
above a live-editable input showing the correct number.

**Weather-node's own devices** (`rasbora-aquarium`) got real
`step`/`min`/`max` values for the first time as part of this
(`temperature`: 0.5/-40/60, `humidity`: 1/0/100, `pressure`: 1, `light`:
50/0/4095) - both the migration file and a live `UPDATE` against the
already-seeded rows (migrate-extra's own idempotency means editing the
file alone doesn't retroactively touch a row that already exists).

Live-verified: typed `1200` directly into `weather-node-light`'s new
input and pressed Enter (no `+`/`-` click) - committed immediately,
visible in the collapsed row, the Value table, and the header's own
Simulation badge context all at once; clicked `+` once afterward and
confirmed it stepped by exactly 50 (`1200` -> `1250`), the configured
per-device step, not a hardcoded default.

## 68. DevSimulator.jsx - two generic crashes in the per-type generic fallback, found live wiring a private String-valued Device type

2026-08-23, live-verifying a private target project's own new Device
types (a writable String-valued actuator type and a readOnly Uint32
counter type, both target-project-private per section 31's own
extension points - no such type exists in this library itself).
`apps/ui/src/views/devices/DevSimulator.jsx` lists every virtual Device
across the whole fleet and, absent a per-type `CustomSimulator`
registration, falls back to a generic renderer keyed on `valueType` -
that fallback had never been exercised against a String-valued or
integer-valued Device before, and broke in two independent ways:

- The generic fallback only branched on `Bool` vs. "else `NumericStepper`"
  - `NumericStepper`'s own `Number(value)` on a real string is `NaN`,
    and `NaN !== NaN` is always `true` in JS, so its own render-time
    state-sync (`if (current !== syncedCurrent) { setSyncedCurrent(...);
    setText(...) }` - the documented React pattern for "adjust state
    when a prop changes") never stabilizes and calls `setState` on every
    single render forever - "Too many re-renders" (React error #301),
    crashing the entire page, not just one row. Fixed with a dedicated
    branch keyed on the Device's *runtime* value type (`typeof
    currentValue === 'string'`), not its `valueType` field alone -
    `light-level` (section 66, a computed Device with no EdgeX backend
    at all) turned out to have `valueType: null` despite its value
    genuinely being a string (`"medium"`), which `detail.valueType ===
    'String'` alone missed. A readOnly string (computed Devices like
    `light-level`) renders as plain text, since there is nothing to
    write back to for a derived value; a writable one renders an
    editable text input.
  - The generic `NumericStepper` fallback also hardcoded `step={0.5}`
    for every remaining (non-Bool, non-string) Device - fine while
    `Float32` was the only numeric `valueType` in the library, but any
    `Uint32` Device (e.g. `heartbeat`) rejects a fractional write
    (`strconv.ParseUint: parsing "0.5": invalid syntax`, EdgeX's own
    error). Fixed by deriving the step from the Device's own
    `capabilities.step` first, falling back to `1` for any integer
    `valueType` (`/^u?int/i` - `Uint16`/`Uint32`/`Int32`/etc.) and `0.5`
    only for genuinely fractional types.

Both confirmed fixed live: Dev Simulator renders a String-valued Device
(editable text input) and an integer-valued Device (now-integer stepper,
no more EdgeX rejection) without crashing, alongside `light-level`'s own
plain-text cell (readOnly, string, no EdgeX backend).

## 69. `devices.name` uniqueness narrowed from global to per-node

2026-08-23. Reported inconvenient directly: `name` had a plain global
UNIQUE constraint (`devices_name_key`, the original column-level
`unique: true` from `1690000000001_create-devices-table.ts`, never
touched since) - meaning a second instance of any node type could never
reuse that type's own device names (e.g. a second `control-node`
re-seeding its own `...-led-green`-style names), confirmed as a real,
already-present limitation via every existing seed file (all name every
device `<node-type>-<slot>`, never `<node-instance>-<slot>`).

`name` is a separate column from `edgex_device_name` (each with its own
independent UNIQUE constraint) - `name` is the user-editable display
label (`PATCH /devices/:id/name`), `edgex_device_name` is what actually
goes to EdgeX and has to stay globally unique since that's EdgeX's own
requirement, untouched here. The Model State Validator
(`apps/api/src/validator.ts`) already resolved forbidden-state device
names via a node-scoped lookup (`findDeviceByNodeAndName`) - the app's
own business logic already only ever needed per-node uniqueness; the DB
constraint had simply been stricter than necessary.

New migration (`1690000000052_devices-name-unique-per-node.ts`) drops
`devices_name_key` and replaces it with TWO partial unique indexes, not
one plain composite `UNIQUE(node_id, name)`: Postgres treats every NULL
`node_id` as distinct from every other in a composite UNIQUE, so a plain
composite constraint would leave standalone devices (`node_id IS NULL`)
completely unconstrained by name instead of merely node-scoped - there's
no node for them to be scoped to. Confirmed with the user: standalone
devices keep their previous global-uniqueness behavior
(`devices_name_unique_standalone`, `UNIQUE (name) WHERE node_id IS
NULL`); node-attached devices get the new per-node scoping
(`devices_name_unique_per_node`, `UNIQUE (node_id, name) WHERE node_id
IS NOT NULL`).

`routes/devices.ts`'s rename route (`PATCH /devices/:id/name`) already
handled the unique-violation case generically (catch `23505`, return
409) - left its error message scope-neutral ("a device with this name
already exists") rather than claiming either "on this node" or
"globally", since which one actually fired now depends on whether the
device is node-attached, and the route has no cheap way to tell without
an extra query.

Live-verified directly against Postgres (not through the API - no
runtime "create device" route exists, devices are only ever created via
migrations): two devices on two different nodes now successfully share a
name; two devices on the SAME node with the same name still correctly
reject (`devices_name_unique_per_node` violation); two standalone
devices (`node_id IS NULL`) with the same name still correctly reject
(`devices_name_unique_standalone` violation) - all three cases confirmed
in a rolled-back transaction, no lasting test data left behind.

## 70. `nodes.seed_key` - target-project seed migrations no longer duplicate a Node on every `migrate-extra` re-run

2026-08-23, same day as §69, surfaced investigating a user report of
stale duplicate nodes in `rasbora-aquarium`'s own DB
(`control-node-01`/`weather-node-01`, both empty or nearly-empty
shells alongside the real, in-use `Main node control`/`Weather
Station`). Root cause: `nodes.name` has its own real UNIQUE constraint
(`nodes_name_key`), and every target-project seed `*.sql` file
(`001_seed_control_node.sql`, `002_seed_weather_node.sql`,
`003_seed_aquarium_light.sql`, all in `rasbora-aquarium`) matched its
Node INSERT via `ON CONFLICT (name)` - exactly the same idempotency
strategy already used for `devices.edgex_device_name`. The difference:
`devices.edgex_device_name` is deliberately never touched by the UI
(only `devices.name` is user-renameable), but Nodes have no such second,
UI-invisible identity column - `nodes.name` IS the only identity a Node
has, and it's just as user-renameable (`PATCH /nodes/:id/name`) as a
Device's own `name`. Once a seeded node got renamed via the UI (as both
of these had been, independently, at some earlier point), the literal
string in the seed file's `ON CONFLICT (name)` no longer matched any
existing row, and `migrate-extra`'s own re-run-every-container-start
design (`docker-compose.yml`'s own comment: "re-runs every *.sql file on
every container start") silently inserted a fresh, empty duplicate node
instead of recognizing the real one. `weather-node-01` additionally
picked up one duplicate DEVICE too (`weather-node-light-level`) - the
computed `light-level` device (§66, no `edgex_device_name` at all) has
no idempotency key of its own either, keyed only by `node_id` matching a
node it could no longer find (the very same rename problem, one level
down).

Fixed with a new nullable, unique `nodes.seed_key` column
(`1690000000053_add-nodes-seed-key.ts`) - the Node-level equivalent of
`devices.edgex_device_name`: a UI-invisible anchor only a seed
migration's own `ON CONFLICT` ever reads or writes, `name` stays exactly
as freely renameable as it always was. Each of the three target-project
seed files now leads with a one-time `UPDATE nodes SET seed_key = '<the
same literal string the file has always used for name>' WHERE type =
'<node type>' AND seed_key IS NULL` - this is what makes the fix
self-healing for every already-renamed deployment, not just future
ones: it backfills `seed_key` onto whatever the real, live node of that
type happens to be right now, however it's currently named, the very
first time the updated file runs. Every subsequent `(SELECT id FROM
nodes WHERE name = '...')` subquery in these files (device `node_id`
resolution, the computed device's own `NOT EXISTS` guard, the process
config's `nodeId`/`lightNodeId`/`panelNodeId`) switched to `WHERE
seed_key = '...'` too, since `name` can no longer be trusted to match
after a rename.

Cleaned up live in `rasbora-aquarium`'s own DB before writing the
fix: deleted the two empty node duplicates (`control-node-01`,
`weather-node-01`) plus a third, unrelated pre-existing empty
`control-node` duplicate found in the same pass (`System control`, same
root cause, from even earlier) and the one orphaned `weather-node-
light-level` device (`nodes.id → devices.node_id` is `ON DELETE SET
NULL`, not CASCADE - deleting the node alone left the device behind as
a newly-standalone row, needing its own explicit cleanup). Verified the
backfill+fix together afterward by running `migrate-extra` twice in a
row against the now-clean DB: first run reported `UPDATE 1` for each of
the four backfills (linking the real, already-renamed nodes to their
seed_key) and `INSERT 0 0` for every node/device insert that would
previously have duplicated; second run reported `UPDATE 0` for every
backfill (already linked) and `INSERT 0 0` throughout - full end-to-end
idempotency confirmed, not just reasoned about. `processes` GET
afterward confirmed every affected process still resolves its
`nodeId`/device references correctly and remains non-critical.

## 71. Extension points (section 31) extended: private node-type Library packages, private process-kind UI panels

2026-08-24. A target project's own node-type/business-domain content had
been leaking into this repo's own `devices/nodes/` and `apps/ui/src/
views/processes/` because two of section 31's five extension points
didn't actually exist yet when that content was first built - discovered
relocating a private target project's own node types + process-kind UI
out of core, confirming they belonged there in the first place. Both
gaps are now closed, generically, not specific to whichever project
first needed them:

**Private node-type Library packages** - `libraryCatalog.ts`'s own
`syncLibrary()` previously walked `config.apiPlugins.extraDir` flat, kind
`"device"` only (a target project's own `plugins/<name>/library.json`
files, sourced from the SAME `plugins/` directory `EXTRA_API_PLUGINS_DIR`
already mounts for `process.ts`/`api.ts`/`ui/register.js`). A private
NODE type (`node.yaml` + `library.json` + `icon.svg` + `firmware/`) had
no equivalent - core's own `devices/nodes/` was the only tree
`syncLibrary()` ever scanned for kind `"node"`. Fixed by restructuring
the private walk to mirror core's own `standalone/`/`nodes/` split:
`extraDir/devices/` (kind `"device"`) and `extraDir/nodes/` (kind
`"node"`), both using the exact same `walk()`/`findIcon()`/`upsertItem()`
machinery core's own trees already use - `library_items.id` (the
library.json's own `id` field, not `folder_path`) is the `ON CONFLICT`
key, so an already-seeded Node's live DB row (its `nodes.type` join
target) updates in place when its Library package moves from core's
`devices/nodes/<type>/` to a private `plugins/nodes/<type>/`, rather than
duplicating. Zero prior consumers of the old flat device-only private
walk existed anywhere (checked both target projects), so this
restructuring needed no migration/back-compat shim.

**Private process-kind UI panels** - `ProcessesTable.jsx`'s expandable-
detail dispatch (`KIND_PANELS`) and `ProcessSettingsModal.jsx`'s
kind-specific Settings-popup section (`EXTRA_SETTINGS_SECTIONS`/
`EXTRA_CONFIG_FIELD`) were both hardcoded object literals living in this
repo's own UI source, directly importing every kind's panel/section
component by name - including a target project's own process kinds,
which had no path to register a panel without editing these two core
files. New `processTypeRegistry.js` (`processPanels`/
`processSettingsSections`/`processSettingsConfigFields`, plain objects
read via bracket access - same "avoid react-hooks/static-components"
reasoning `deviceTypeRegistry.js` already documents) plus
`builtinProcessTypes.js` (core's own kinds, mirroring
`builtinDeviceTypes.js`) and `pluginProcessTypes.js` (`import.meta.glob(
'plugins/*/ui/register.js', { eager: true })` - deliberately the SAME
glob pattern `pluginDeviceTypes.js` already uses, not a second file
convention; a target project's one `register.js` can call
`deviceTypeRegistry.*` and/or `processTypeRegistry.*` as needed, ES
module caching means importing the same file from two glob call sites
still only runs its side effects once). `ProcessesTable.jsx`/
`ProcessSettingsModal.jsx` now read `processPanels`/
`processSettingsSections`/`processSettingsConfigFields` instead of
owning the maps themselves - `control-node`/`weather-control` (this
repo's own node types, runner lives in a target project) still register
their panel here via `builtinProcessTypes.js`, same as before, just
through the registry instead of a literal map entry.

**A private plugin reaching core's own shared modules, and even core's
own third-party packages, turned out to need real fixes on every side -
none of this had ever been exercised by a real file before**:

- UI-side (`apps/ui`), reaching core's own JS module tree: a target
  project's own `plugins/*/ui/*.jsx` is compiled into the SAME Vite
  bundle as core's own source (via `additional_contexts` in that
  project's own Dockerfile) - the pre-existing `find: 'src/',
  replacement: apps/ui/src/` alias (`vite.config.mjs`, previously unused
  by anything) lets a plugin file `import { processTypeRegistry } from
  'src/processTypeRegistry'` and reach core's own module tree despite
  living outside it.
- UI-side, reaching a third-party package (`@coreui/*`): a **second,
  independent** resolution gap, found live the moment a real
  `plugins/*/ui/register.js` file finally existed to exercise it -
  `pluginDeviceTypes.js`'s own `import.meta.glob('plugins/*/ui/
  register.js', ...)` had zero real consumers in any target project
  before this, so this exact failure mode (a glob-discovered file
  outside `apps/ui`'s own package importing a bare `@coreui/react`)
  had simply never been built before. Confirmed live:
  `@coreui/react`/`@coreui/icons`/`@coreui/icons-react` only exist as
  symlinks under `apps/ui`'s own `node_modules` (`ls
  /workspace/node_modules/@coreui` - not found; `/workspace/apps/ui/
  node_modules/@coreui` - three symlinks into `.pnpm`), never hoisted to
  the workspace root a glob-discovered file's own upward Node resolution
  would reach - same root cause `react` itself was already pinned for,
  just never extended to `@coreui/*` since nothing had needed it. Fixed
  with three more `vite.config.mjs` aliases, same shape as the existing
  `react`/`react/` pair.
- API-side (`apps/api`), reaching core's own `pool` (`db.ts`) AND a
  third-party package (`pg`) at once: a private `plugins/*/api.ts` is
  loaded via a plain runtime `import()` from an arbitrary on-disk path
  (`apiPlugins.ts`) - Node's own relative-import resolution would never
  reach back into `db.ts` from a file living outside that package, and
  (confirmed live, same class of bug as `@coreui/*` above)
  `import { Pool } from "pg"` throws `ERR_MODULE_NOT_FOUND` at runtime
  for the same reason - `pg` is only hoisted under `apps/api`'s own
  `node_modules`. Vite's alias mechanism has no runtime-`import()`
  equivalent, so the fix here is different in kind, not just in name:
  `loadApiPlugins()` now passes its own already-open shared `pool` as
  the plugin's own Fastify `opts`
  (`app.register(mod.default, { pool })`) - a plugin's default export
  signature is now `(app, { pool }) => Promise<void>`, receiving the
  dependency as an argument rather than importing it at all, the exact
  same "receive dependencies as arguments" reasoning `process.ts`'s own
  `apiClient`/`logger` injection (`processPlugins.ts`) already
  established - one shared pool, not a second connection pool per
  plugin.
- Orchestrator-side (`apps/orchestrator`), reaching a private route: a
  private process kind reaches its own private API routes via
  `apiClient`'s own new generic `request<T>(path, options)` escape
  hatch, added alongside every already-typed method rather than adding
  a one-off typed method for each private route as it comes up - no
  resolution problem here, since `process.ts` already received
  `apiClient` as a function argument rather than importing it (the
  precedent the two fixes above both cite).

## 72. Simulation processes (`processes.type = 'simulation'`) - a third process type alongside controllable/permanent

2026-08-29. A process kind that generates a plausible value for a
readOnly device over time (e.g. ramping a simulated actual power toward
its target, PT4115 soft-start style) rather than reading real hardware.
Scoped as a third `processes.type` CHECK value, not a new table - the
existing `status` (Redis, `processRegistry.setStatus/getStatus`,
already used by Active Buzzer/Alarm Annunciator), `device_id`/`node_id`
(nullable FKs, either covers the "one process per device" and "one
process serving several devices on one node" cases - `config.channels`,
same array-of-target/actual-pairs shape `aquarium-light-control`'s own
`mainChannels` already established), and `config` jsonb were already
everything a simulation process needed. `routes/processes.ts`'s
`withLiveState()` (the `GET /processes` live-status read, already
covering `type === "controllable"`) was widened to include
`"simulation"` too, so a simulation process's on/off reaches the
orchestrator through the exact same per-tick `GET /processes` poll the
tick loop already does for every other kind.

**Two independent gates, both required, before a simulation process's
runner does any work** - found live as a real gap, not a design
choice: an operator's own ON/OFF switch (`process.status`, written
*exclusively* via `POST /processes/:id/action`) is NOT enough on its
own, because it kept ramping even while the target node/device's own
"simulated" flag was off. `apps/api/src/simulationTarget.ts`'s
`isSimulationTargetSimulated()` computes the second gate fresh on every
`GET /processes` and every live broadcast (`processBroadcast.ts`'s
`assembleSnapshot()`) - a simulation process's own runner (the
`process.ts` plugin, via `apiClient`) must see BOTH `status === "on"`
AND `simulationTargetSimulated` before writing anything; either one
false means sleep. These two toggles are deliberately kept as two
separate concepts sharing no code path: the operator switch never
auto-flips (an earlier draft had `PATCH /nodes/:id/simulated`
unconditionally re-syncing every attached simulation process's status
on every call, including no-op PATCHes with an unchanged value - fixed
by only syncing on a real transition), and a node/device's own
`simulated` toggle never reads or writes `process.status` at all.

**UI status label - four states, not the generic OK/Warning/Error a
controllable/permanent process shows**: Off (operator switch is off -
the row's label AND background color deliberately do not react to
`critical`/`warning` at all, even a stale one from before the switch
was flipped off - `ProcessesTable.jsx`'s `overrideRowColor` prop, only
supplied by the Simulator page), Sleep (on, but
`simulationTargetSimulated` is false), Active (on and target is
simulated), Error/Warning (as usual, `critical`/`warning` flags win
over Sleep/Active exactly like they do everywhere else).
`RowStatusBadge`'s new optional `defaultLabel` prop only overrides the
"OK" fallback - it never touches the danger/warning label lookup, so
the plain Processes page keeps its own "OK"/"Error" unchanged. The
Simulator page (renamed from the old Dev Simulator, `Simulator.jsx`)
also hides the redundant raw ON/OFF badge entirely (`showPower={false}`
prop) since its own status column already folds that into the four
labels above.

**Error casting** - a simulation process is still just a process: if
what it depends on goes wrong (a target/actual device deleted, EdgeX
unreachable, a target value outside the target device's own
`capabilities.min/max`), it casts an error through the exact same
`setCritical`/`syncMessages` pair every other process kind's own
health check already uses - row background, a WemRow message, casting
into whatever Message Casting Groups it's a member of, all for free.
The range check deliberately reads the target device's OWN
`capabilities.min/max` (`devices.capabilities`, already fetched via the
normal `apiClient.getDevice()` call) rather than a redundant separate
config field, so the same check works for any future simulation kind
driven off a target device with its own min/max, not just this one.

**Settings popup** - a `type: 'simulation'` process's own
`ProcessSettingsModal.jsx` drops the generic Tabs section entirely (the
`isSimulation` guard covers both the render AND `handleSave`, so Save
doesn't wipe out nonexistent Tab Group membership) but keeps Message
Casting Groups, laid out side-by-side (`CRow`/`CCol`) with a kind-
specific config form on the right - `aquarium-light-simulation`'s own
`AquariumLightSimulationSettingsSection.jsx` exposes only its ramp
rate; the channel target/actual device-id pairs are deliberately NOT
editable there (they're already visible with live values on the
Simulator panel - making them a raw editable id list would just invite
misconfiguration).

**Only on the Simulator page** (2026-10-10) - `ProcessesList.jsx` drops
`type: 'simulation'` processes at load, so none of the Processes page's
tabs (Dashboard, All, Tab Groups) lists them; the Simulator page is
their one home.

## 73. Settings reorg: new `/service` page, Library moved out of Devices

2026-08-30. Library Catalog moved from the DEVICES nav group into a
new SETTINGS group (`_nav.jsx`), which now reads Service, Users,
Library, Docs in that order. `Service` (`/service`, admin-only -
`adminOnly: true` in `_nav.jsx`, `requireAdmin` on every `/service/*`
API route, same pattern `routes/users.ts` already established) is a
new tabbed page (`apps/ui/src/views/service/Service.jsx`) - Config
(placeholder, "буде розширюватися"), Database (section 76 below),
Commands (section 75 below). The page remembers its own last-open tab
(`usePersistedState`, cookie `rasbora.servicePage`) - falls back to
the first tab in the list on a fresh visit or if the saved key no
longer matches any tab, rather than hardcoding a default.

## 74. Type-column Library deep links, private `plugins/processes/` tree

2026-08-30. Every Nodes/Devices/Processes list row's own "type"/"kind"
column is now a link (`LibraryTypeLink.jsx` - plain blue, no
underline, literal text "link", `title` = the real type name) that
opens `#/library?kind=X&type=Y` in a new tab, filtered down to just
that one Library item. Processes previously had no Type column at all
(`process.kind`, not `processes.type` - a different, unrelated concept
with no Library correspondence) - added as a new last-column-before-
Actions, matching Devices/Nodes' own existing convention.

Backend: `GET /library/items/by-type?kind&typeName` (`routes/
library.ts`) resolves a (kind, typeName) pair straight to its Library
item + breadcrumb - the existing `/library/items/:id/location` only
resolves an id (which a Type-column click never has) to a place to
browse. Frontend: `LibraryBrowser.jsx` gained a "single-item filter"
mode driven by the URL's own `kind`/`type` query params (read once on
mount) - a banner ("Showing only X" + Clear filter) replaces the normal
category browser entirely while filtered, distinct from the pre-
existing `handleNavigateToItem` (a `library-item://` doc link) which
scrolls to an item within its full category listing instead of hiding
everything else.

**Private process kinds had never had a Library entry at all** - found
live the moment this feature's own by-type lookup 404'd for a private
target project's own custom process kinds. `libraryCatalog.ts`'s
private-plugin scan only ever walked `plugins/devices/` and
`plugins/nodes/` (its own header comment used to say "no private
processes tree yet, since a process kind's own registration already
happens at runtime via `plugins/<name>/process.ts`, not through this
design-time catalog" - true, but meant the Library Catalog simply had
nothing to resolve a private process kind to). Fixed generically, not
per-project: `syncLibrary()` now also walks `extraDir/processes` (kind
`"process"`) - deliberately a SEPARATE location from where a kind's own
`process.ts` actually lives, the same "design-time catalog independent
of runtime registration" split the public `devices/processes/` tree
already has. A target project adds one `plugins/processes/<kind>/
library.json` per private process kind it wants resolvable; nothing
else about how that kind's `process.ts` is loaded changes.

## 75. Service->Commands: host Shutdown/Restart via D-Bus/systemd-logind

2026-08-30. `apps/api/src/systemCommands.ts` + `routes/service.ts`
(`GET /service/commands`, `POST /service/commands/:id/run`, both
`requireAdmin`) - calls `org.freedesktop.login1.Manager`'s
`PowerOff`/`Reboot` over D-Bus (`dbus-next`), not
`child_process.exec('shutdown -h now')`, which would at most affect the
container's own PID namespace, never the real host machine it runs on.
Gated behind `SHUTDOWN_ENABLE`/`RESTART_ENABLE` (both default `false`)
- the route and UI exist unconditionally on every deployment, but stay
403'd/disabled until an operator opts in on a deployment where powering
off the host is actually intended (a Raspberry Pi, not a shared dev
box). The UI (`Service.jsx`'s `CommandsTab`) renders its command rows
as a real `<CTable>`, not a fixed-fraction Bootstrap grid (`row`/
`col-3`) - a table's own column-width behavior sizes the button column
to its widest cell and every row shares that width, so "Shutdown"/
"Restart" come out consistently sized without hardcoding a guessed
fraction of the container.

**Two infrastructure gaps found live, neither in the original plan**:

1. The `api` container has zero host-level privileges by default
   (confirmed by grepping `docker-compose.yml` for `privileged`,
   `pid:`, `cap_add` - all absent) - a bind mount of
   `/run/dbus/system_bus_socket:/run/dbus/system_bus_socket` (read-
   write) into the container is the chosen mechanism, avoiding
   `--privileged`/`pid: host` entirely, the same general approach Home
   Assistant's own Supervisor uses.
2. The socket mount alone was NOT sufficient - Docker's own default
   AppArmor profile (`docker-default`, applied to every container on a
   host unless overridden) blocks a container from sending ANY D-Bus
   method call at all, even a harmless read-only one (confirmed via the
   kernel audit log: `apparmor="DENIED" operation="dbus_method_call"
   ... label="docker-default"`). Fixed with `security_opt:
   [apparmor:unconfined]` on the `api` service in both `docker-
   compose.yml` files - the same tradeoff Home Assistant's Supervisor
   container accepts for the identical reason. This container loses
   AppArmor confinement entirely, not just for D-Bus - a real security
   posture change, done only after the user explicitly chose it over
   two other options.

Verified without ever calling a real `PowerOff`/`Reboot`: `CanPowerOff`/
`CanReboot` (read-only D-Bus queries logind exposes for exactly this
kind of dry-run check) returned `yes` once both fixes above landed,
proving the whole chain works; `SHUTDOWN_ENABLE`/`RESTART_ENABLE`
stayed `false` throughout, so `GET /service/commands` reports both
commands disabled and `POST .../run` 403s regardless.

## 76. Service->Database: System Stamps (config backup/restore) and Logs management

2026-08-30. `apps/api/src/systemStamps.ts` + `routes/serviceDatabase.ts`
(all `requireAdmin`) split the schema into two buckets: 15 "config"
tables (`devices`, `nodes`, `processes`, `users`, every `*_groups`
table, `message_*`, `light_templates` - `CONFIG_TABLES`, kept in a
topological/FK-safe order for INSERT after TRUNCATE) and 3 "logs"
tables (`log_command`/`log_device`/`log_messages` -
`LOG_TABLES`), managed independently. `library_categories`/
`library_items` (re-derived from disk on every Library sync - restoring
stale rows would fight the live sync) and `pgmigrations` (schema-
version bookkeeping) are outside both buckets on purpose.

**A "System Stamp"** is a JSON snapshot of every config table,
deliberately saved as a plain file (`config.systemStamps.dir`, a new
`api-system-stamps` Docker volume mirroring the existing `api-avatars`
pattern) rather than a row in the very database it snapshots. Each
dump embeds `projectName` (`config.postgres.database`) and the full
list of currently-applied migration names - `applyStampDump()` rejects
(409, `StampCompatibilityError`) a stamp from a different project or a
schema that doesn't exactly match, before touching any data ("the
compatibility check" the feature was built to have). It also validates
every dumped row's own column names against `information_schema` for
the actual table - the real defense against a crafted/malformed
uploaded dump reaching raw SQL as an interpolated column list, not just
a stricter compatibility check.

Five top-level actions (`DatabaseTab.jsx`, rendered as a real `<CTable>`
donut chart hand-rolled in SVG - no new chart-library dependency - on
the left, height-matched to the action table via a `CRow`'s own default
`align-items: stretch`): **Save State** (snapshot now, persisted as a
file, appears in the CRUD list below), **Download State** (an ad-hoc
snapshot streamed straight to the client via `Content-Disposition:
attachment`, never written to disk server-side), **Upload State**
(pick a file, validate, apply directly), **Download Logs** (the same
ad-hoc-download shape as Download State, but for the 3 log tables - a
deliberately simpler envelope with no `migrations`/`formatVersion`,
since logs are never uploaded back, only downloaded or cleared), and
**Clear Logs** (`TRUNCATE` the 3 log tables - replaced 2026-10-17 by a form with a choice of what and up to when: see "Clear Logs with a choice" below). **Apply** exists ONLY as
a per-row action in the CRUD list of saved stamps below both blocks,
never as a top-level button - a saved stamp needs to be picked before
"apply" means anything.

**Three real bugs, all caught only by live-testing "apply a stamp back
onto itself"** (safe - it restores identical data, so before/after row
counts and sequence values can be diffed with zero risk) rather than
trusting a bare `{ok: true}` response:

1. `light_templates.channel_spectrum` is a jsonb column whose value is
   a top-level JSON ARRAY, not an object. `pg`'s own automatic
   parameter serialization checks `Array.isArray` before checking "is
   this an object" - a JS array bound as a query parameter gets
   formatted as a Postgres ARRAY literal (`{a,b}`), which is exactly
   correct for `processes.actions` (a real `text[]` column) but wrong
   for a jsonb column storing an array, and Postgres rejected it
   ("invalid input syntax for type json"). Fixed by reading each
   column's real `data_type` from `information_schema` and explicitly
   `JSON.stringify`-ing only json/jsonb columns before binding them.
2. `TRUNCATE ... RESTART IDENTITY` resets every SERIAL sequence to 1,
   but every row is then re-inserted with its own explicit `id`
   (preserved from the dump) - which never advances a sequence. After
   one Apply, `devices_id_seq` sat at 1 while real ids ran into the
   hundreds; the very next auto-generated insert (a device created
   normally through the UI) would have collided with an existing row.
   Fixed with a per-table `setval(pg_get_serial_sequence(...), max(id),
   ...)` after that table's inserts - guarded in TypeScript (checking
   `information_schema` for an `id` column), not in the SQL itself,
   because `pg_get_serial_sequence` raises a hard error rather than
   returning NULL for a table with no `id` column at all (every
   composite-PK join table, `message_levels`), as opposed to a column
   that exists but has no sequence (`message_signal_timing`'s fixed
   singleton row) - a SQL-side `IF ... IS NOT NULL` guard never gets a
   chance to catch the former case.
3. `log_command.action` has its own Postgres CHECK constraint,
   completely separate from the TypeScript `DeviceCommandAction` union
   in `commandLog.ts` - widening the TS type to add `'set-state'`/
   `'clear-logs'` did nothing to the actual database constraint, and
   `logCommand()` is deliberately best-effort (swallows its own
   errors), so every `set-state`/`clear-logs` audit insert failed
   completely silently - zero rows, zero visible errors anywhere.
   Migration `1690000000055` widens the constraint to match.

Apply/Upload log a `set-state` command, Clear Logs logs `clear-logs`
(`log_command`, both device_id/process_id absent - "System" is the
target shown in `CommandLogsTab.jsx`'s own fallback) - the only two
Database actions the feature was asked to audit; Save/Download aren't
destructive to live data, so they aren't logged. Clear Logs also calls
`broadcastForced("clear-logs")` (`processBroadcast.ts`, the same helper
`routes/processes.ts`'s own ON/OFF actions and forced-broadcast route
already use) right after clearing - the clearing itself (now `logCleanup.ts clearLogs`) already
resyncs the header's own Redis-cached unread-warning/error counters
(`processMessages.ts`'s `wem:unread:*`, incrementally maintained on
every hide/create, NOT derived fresh from `log_messages` on read - a
raw `TRUNCATE` alone left them showing stale pre-clear numbers, making
the whole action look like it silently did nothing even though the
rows were genuinely gone) via `initUnreadCounts()`, but without the
forced broadcast a client only found out on the next periodic tick (up
to `PROCESS_STATE_BROADCAST_INTERVAL_MS`, 5s later).

## 77. `GET /devices/:id` broadcasting `value: null` on a transient EdgeX read failure - live value blinking once/sec

Reported against `rasbora-aquarium`'s own Devices page (a light
channel's Watts reading visibly disappearing and redrawing about once a
second), but the bug lives entirely in this repo - any project polling
a Device this way at a high-ish cadence (a Data Logger `periodSeconds:
1`, in the reported case) can hit it.

`routes/devices.ts`'s `GET /devices/:id` defaults `let value: unknown =
null` before attempting a live EdgeX read, and only overwrites it on
success. On a transient failure (`readValue()` throws - a core-command
timeout under load, in the observed case) the `catch` block only logged
a warning; `value` stayed `null`, and the handler went on to call
`publishDeviceReading(device, readingOrigin, value, "device-read")`
unconditionally - broadcasting `value: null` over the live `device`
socket domain to every connected client regardless of whether the read
actually succeeded.

On the client, `useLiveDevice.js`'s own reducer does `if ('value' in
event) { next.value = event.value; ... }` - the key being merely
*present* (even as `null`) was enough to clobber the last known-good
reading, and both consumers that key feeds (`DevicesList.jsx`'s own
`ValueCell` in the collapsed row, `formatFieldValue` in the expand
row's plain Value line) render `null`/`undefined` as `-`/blank. One
transient EdgeX hiccup per second (matching whatever's re-polling this
route at that cadence) reads as the value itself "flickering."

This is the exact same bug CLASS commit `640000c` already fixed once
for `mode`/`valueAuto`/`valueManual`/`isOverdue`/`expiresAt` (a sparse
event without those fields was clobbering them with `undefined`) - but
`value` itself was never given the same guard, since every OTHER
publish site (`dualDevicesModel.ts`'s own `publishState`/
`publishReading`) always has a real reading to report.

Fixed by reusing `DeviceEventEnvelope.value`'s own EXISTING optionality
(`value?: unknown`, already documented there for a metadata-only event
that has no reading of its own) for this case too: `GET /devices/:id`
now tracks a `readFailed` flag separately from `value` staying at its
`null` default, and passes `undefined` (not `value`) to
`publishDeviceReading` when the read failed. `publishDeviceReading`
itself now only includes the `value` key in the published envelope
when it's not `undefined` - so a failed read publishes an `isOverdue`/
`expiresAt` update (still needed - staleness tracking must keep
working even while EdgeX is unreachable) with no `value` key at all,
letting `useLiveDevice.js`'s own `'value' in event` check correctly
leave the client's last known-good value untouched, exactly like a
metadata-only event already does. The route's own REST response body
(the one-time mount fetch) is unaffected - it still honestly returns
`null` for a request that itself failed to read a value; only the
recurring live-socket broadcast to already-connected clients was ever
wrong.

Also bumped `NumericStepper.jsx`'s own display/commit precision from a
hardcoded 2 decimals to a new optional `precision` prop (default `2`,
so every existing caller is unaffected) - `DevicesList.jsx`'s own
numeric Override control was rounding a Float device's reading to 2
decimals even though the plain read-only Value line right next to it
already showed full precision, which read as an inconsistency once the
value-blink fix above made it obvious the underlying data itself was
never rounded. Now passes `precision={0}` for an int-typed device
(nothing to gain from decimals) or `precision={6}` for a Float one
(enough for any practical reading without displaying raw floating-
point noise) - scoped to this one caller only.

Live-verified in `rasbora-aquarium` (both this repo's own api/ui
images are built FROM this source tree via each sibling project's own
`additional_contexts: rasbora`, so a rebuild there exercises this
fix directly): the Devices list's own aquarium light-power-target rows
already showed full un-rounded precision (`2.6729559748427194`,
confirming that display path was never the problem); the expand row's
own Override input, previously capped at 2 decimals, now shows several
more. No console errors.

## 78. `ProcessesTable.jsx`'s own expanded-row cell had no width ceiling - any process kind's wide Panel could inflate the whole page

Reported live (2026-09-19) against `rasbora-aquarium`: opening its
Month/Year Profiles tabs (each grew to 10 columns after that project's
own recent "Max Total Wh" work) sometimes forced the whole Processes
page into an unwanted extra vertical scrollbar too, not just a
horizontal one on the wide table itself.

Root cause was here, not in the aquarium project: this file's own
expanded-row cell renders `<Panel process={process} .../>` (whichever
process kind's own registered panel component - `processTypeRegistry`)
directly inside `<CTableDataCell colSpan={showPower ? 6 : 5}
className="p-0">`, with no width constraint of any kind on that cell's
own content. CoreUI's `CTable` defaults to `table-layout: auto`, and
that algorithm still consults a descendant's own *preferred*
(min-content) width when sizing columns - even through a nested
`.table-responsive` wrapper (`overflow-x: auto`) that has no explicit
width of its own - so any process kind whose Panel renders a table
wider than the available row (exactly what happened once
aquarium-light-control's own Month/Year Profiles tabs grew past ~10
columns) inflates THIS table's own column sizing, and from there the
whole page, instead of scrolling inside its own row like it should.

This is the identical root cause `rasbora-aquarium`'s own AGENTS.md
already documented once for a narrower case ("Power Curves polish:
Editor width/scroll fix", 2026-09-04) - a wide `EqualizerEditor` chart
inside that project's own `CTableDataCell colSpan={5}` doing the same
thing to ITS OWN table. Same fix, applied here instead so every
process kind's own panel is protected, not just that one aquarium tab:
wrapped `<Panel/>` + `<WemRow/>` in
`<div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)' }}>`
- an explicit `minmax(0, ...)` grid track is the one sizing context
that actually ignores a descendant's intrinsic content width, unlike
plain block/table layout (where a plain `overflow: auto` wrapper's own
`min-width: 0` doesn't propagate through a table ancestor).

Live-verified in `rasbora-aquarium` (rebuilt `ui`, which bundles
this file via its own `additional_contexts: rasbora`): injected a
temporary `body { max-width: 1000px }` constraint via devtools console
before and after the fix, on the Month Profiles tab specifically (its
own widest table at the time) - before, `document.body.scrollWidth`
stayed at 1708px regardless of the constraint (genuine overflow,
clipped only visually by the injected `overflow-x: hidden`); after,
`document.body.scrollWidth` matched the constraint exactly (1000px,
properly contained). No other process kind's own panel was available
to cross-check live in this session, but the fix is structural (this
file's own shared expand-row cell, not anything aquarium-specific), so
every registered panel benefits equally.

## 79. MQTT transport for network nodes + device broker (AI Analyzing Camera, stage 1)

2026-09-26, stage 1 of the AI Analyzing Camera plan (AGENTS_TO_DO.md,
2026-09-24/26). First network (WiFi/Ethernet) transport, alongside CAN -
infrastructure for every future network node, not camera-specific.

**Principle.** Nodes reach the Device API only through our own gateway
(`apps/device-service`); an MQTT node is just another `PhysicalTransport`
(`internal/transport/mqtt`), so physical/virtual switching, simulation and
the Virtual Node Runtime (sections 6, 48) work unchanged. Not the official
EdgeX device-mqtt service - that would bypass exactly that logic.

**Device broker** (`device-mqtt-broker` in `docker-compose.edgex.yml`,
config `config/device-mqtt-broker/mosquitto.conf`) - a separate
Mosquitto instance from `edgex-mqtt-broker` (EdgeX's internal bus, never
exposed). Published on all interfaces via `DEVICE_MQTT_HOST_PORT` (core
1883, target projects 1983 by default, in `check-ports.sh`'s
`PORT_VARS`) because LAN nodes connect to it. **Anonymous, LAN only** -
node authentication and TLS are deferred to the platform-wide
authorization task; do not expose it beyond the LAN before that.
`max_packet_size` (4 MB) sized for a whole camera frame in one message;
`persistence false` (read-only container, runs as the image's own uid
1883 so the entrypoint doesn't try to chown a read-only root).

**Transport** - registered in `driver.Initialize` only when
`DEVICE_MQTT_BROKER_URL` is set (plus `DEVICE_MQTT_TOPIC_ROOT`,
`DEVICE_MQTT_CLIENT_ID`, all from `.env` via compose); without it an
mqtt-bound device fails validation as "unknown transport". One shared
paho client (already an indirect EdgeX SDK dependency, now direct),
`ConnectRetry`+`AutoReconnect`, subscription re-made in `OnConnect` -
live-verified: a broker restart and a device-service restart both
recover on their own.

Topics (every Rasbora device is atomic - one resource - so topics are
per device, not per resource):

```
<root>/<node>/<device>/state   device -> NE  (publish retained)
<root>/<node>/<device>/set     NE -> device  (not retained)
<root>/<node>/<device>/event   device -> NE  (stage 2, push events)
<root>/<node>/status           online/offline via Last Will (later)
```

A device binds via its protocol properties: `transport: {type: "mqtt",
node: "<node>", device: "<device>"}` (`device` defaults to the EdgeX
device name; `/`, `+`, `#` rejected). Payload = plain UTF-8 text of the
value (`21.5`, `true`/`false` (also `1`/`0`, `on`/`off`), strings raw);
binary (images) comes with the Media Store stage. Read = latest `state`
payload from the cache, origin = its receipt time (same staleness
contract as CAN, section 59); nothing received yet = read error, like
CAN. Write = QoS 1 publish to `set`, not retained (outputs are
re-asserted every tick; a retained command could re-apply a stale value
to a node reconnecting much later).

**Known limitation:** a retained `state` from a node that has since died
is re-delivered after a device-service restart with a fresh receipt
time, so it reads as fresh. Acceptable for the intermittent ("sleeping")
nodes this is first used for; revisit (MQTT v5 message expiry, or a
node-side timestamp) before relying on MQTT staleness for safety.

Live-verified (aquarium stack, temporary EdgeX devices created via the
metadata API, removed afterwards): read before any state -> "no data
received yet"; retained `21.5` -> read 21.5; write Led=true -> `true` on
`nexus/bench/led/set`; invalid payload -> clear decode error; value
recovered from retained after a device-service restart. Unit tests:
`internal/transport/mqtt/codec_test.go` (payload codec, topics, device
properties).

## 80. Device push events: gateway -> EdgeX bus -> Devices API -> process hooks (AI Analyzing Camera, stage 2)

2026-09-26, stage 2 of the AI Analyzing Camera plan. Until now every
device value was pulled (orchestrator tick -> `GET /devices/:id` ->
core-command read), so two changes inside one 1s tick collapsed into the
last one and a reaction waited for the next tick. Now a device that
publishes on its own reaches every consumer immediately, through the
platform's existing layers - nothing bypasses the gateway or the
Devices API.

```
node --MQTT state--> device-service --AsyncValues, tag nexusPush--> EdgeX bus
  --> api edgexPushBridge.ts --> publishPushedReading (same path as a read)
  --> nexus.events device.<id>.updated (source "device-push")
  --> UI (messaging-gateway)  +  orchestrator busEvents.ts --> onDeviceEvent hooks
```

**Gateway** (`apps/device-service`). New optional `transport.Pusher`
interface (`Bind`/`Unbind`/`SetPushSink`); the MQTT transport implements
it. The driver keeps bindings in step with EdgeX's device list - all
known devices in `Start()` (AddDevice only fires for devices new this
run), then `AddDevice`/`UpdateDevice`/`RemoveDevice` - bound only while
the device is `physical` on that transport (switched to virtual = no
push), using the profile's single resource (atomic device; a profile
with != 1 resource is logged and skipped). Every `state` payload of a
bound topic becomes an async reading (`Device.EnableAsyncReadings: true`,
`AsyncBufferSize: 16` in `res/configuration.yaml`) tagged
`nexusPush=true` (`transport.PushTag`) at event level. Empty payloads
(retained being cleared) and undecodable ones are not pushed; the latest
payload is still cached for `Read` either way. CAN does not push yet -
same interface when a CAN node with buttons needs it.

**Devices API** (`apps/api/src/edgexPushBridge.ts`). Subscribes to EdgeX's
internal bus (`EDGEX_MESSAGEBUS_HOST`/`PORT`, `edgex/events/device/#`,
`mqtt` npm client, auto-reconnect) and processes **only** events tagged
`nexusPush` - EdgeX also emits an event for every ordinary core-command
read/write, and those already went through the Devices API's own read
path (live-verified: 8s of normal aquarium traffic = 197 `device-read` +
96 `api` events, zero `device-push`). `routes/devices.ts`
`publishPushedReading` maps the EdgeX device name to the Device(s) whose
**currently active** registration it is (`resolveEdgexName` - a node in
simulated mode is not fed by its physical twin) and calls the same
`publishDeviceReading` a read uses. Unset `EDGEX_MESSAGEBUS_HOST` = bridge
off, polling unchanged.

**Orchestrator.** `busEvents.ts` (was deviceEvents.ts) consumes `nexus.events`
`device.*.updated` (own exclusive auto-delete queue, amqp-connection-
manager, config from the same `RABBITMQ_*` env the API uses; unset
`RABBITMQ_HOST` = hooks disabled). Value-less (metadata) events are
skipped. `processDispatch.ts` routes each event to every process whose
kind registered a hook - the process list is the one the last tick
fetched, no API call per event. Plugin API (additive, existing plugins
unchanged):

```ts
register(kind, runner, {
  onDeviceEvent: async (process, event /* {deviceId, value, timestamp, source} */) => { ... },
});
```

Handlers get every device event and filter by `deviceId` themselves (a
process knows which devices it cares about from its own config). A
process's tick runner and its hooks never run concurrently -
`processLock.ts` `runExclusive(processId, fn)` chains them per process
(different processes still run in parallel; a failed run doesn't block
the next) - so plugins' per-process in-memory Maps stay safe without
locking of their own. Missed events while the orchestrator's AMQP link
is down are not replayed - the tick still sees the latest value.

**Simulation needs nothing extra:** a virtual device's value set from the
UI (`.../simulate`) is already published to `nexus.events`, so a process
hook reacts to a simulated image-caster exactly as to a real one.

Live-verified on the aquarium stack with a temporary EdgeX device, registry
row and probe plugin (all removed afterwards): two pushes sent back to back
both reached EdgeX's bus as separate tagged events, both reached
`nexus.events` as `device.<id>.updated` with `source: "device-push"` and
typed values (`true`/`false`, not strings), and both reached the probe
process's `onDeviceEvent` ~50-90ms after publish (incl. `docker exec`
overhead); the binding survives a device-service restart (bound in
`Start()`). Tests: `internal/transport/mqtt/push_test.go` (push, burst,
unbound/invalid/cleared payloads, shared-topic rejection),
`apps/orchestrator/src/processLock.test.ts`.

## 81. Media Store + generic file module + media devices (AI Analyzing Camera, stage 3)

2026-09-26, stage 3 of the AI Analyzing Camera plan. Devices can now
deliver files (camera frames) while staying atomic: the blob goes to a
Media Store owned by the Devices API, and the device's single String
value is that file's Media Store id (claim-check pattern). No DB table.

**Generic file store** (`apps/api/src/fileStore.ts`, tests
`fileStore.test.ts`) - reusable CRUD over a directory of "entries", for
any feature with a modest number of files (hundreds to low thousands per
scope; user's request - one module, not per-feature fs code). Layout
`<root>/<scope...>/<entryId>.<part>`: `entryId` starts with its UTC
creation time (`20260926T071234Z_a1b2c3`) so name order = time order
(newest-first paging = readdir + sort + slice, creation time needs no
metadata); `part` names each file of an entry (`original.jpg`, and
consumers' own derived parts next to it - `preview.jpg`, `result.json`);
deleting an entry removes all parts. Atomic writes (tmp + rename), so
"part X exists" is a safe state flag. `list` supports paging, date range
on the id's own timestamp, and a filter predicate over a sidecar JSON
part (reads every candidate's JSON - fine at this scale). Every segment
validated (no traversal / hidden files), per-part size limit.

**Media Store** (`mediaStore.ts`) - one instance, one scope per Device:
`<MEDIA_DIR>/device-<id>/` - keyed by the registry id (deliberate change
from the plan's `<node>/<device>` names: a rename never orphans history).
The uploaded file is `original.<ext>` (jpg/png/webp). `MEDIA_DIR` is the
`api-media` docker volume, `MEDIA_MAX_FILE_BYTES` the per-file limit
(8 MB default) - both in `.env`.

**Routes** (`routes/media.ts`):

| Route | Who | |
|---|---|---|
| `PUT /media/edgex/:edgexDeviceName?ext=jpg` | gateway | raw body -> stored under the Device whose **active** registration this is (same rule as pushes, section 80) -> `{mediaId}` |
| `GET /devices/:id/media` | UI/processes | `{items, total}`, paged (`offset`, `limit` <= 100, `from`, `to`) |
| `GET /devices/:id/media/:mediaId[/:part]` | UI/processes | the original / one part, `cache-control: immutable` (entries never change) |
| `DELETE /devices/:id/media/:mediaId` | UI (auth) | whole entry |
| `POST /devices/:id/media/simulate` | UI (auth) | multipart upload for a simulated read-only media device: store + write the id through EdgeX + `publishReading` - identical to a real capture for every consumer |

**UI proxy body limit** (fixed 2026-09-26, found by the user's first
real upload): the UI's nginx rejected any request body over its default
1 MB with an HTML 413 before the api saw it - e.g. a normal phone photo
through the Media tab. `nginx.conf.template`'s `/api/` location now sets
`client_max_body_size ${API_MAX_REQUEST_BODY_SIZE}` (`.env`, default
`10m` - keep it >= the api's largest upload limit plus multipart
overhead). The variable is **required** (nginx's envsubst leaves an
unset one literal and nginx won't start) - every project's `.env` needs
it, including `rasbora-smart-home` when it next rebuilds its UI.
Verified: a 3 MB upload now reaches the api (its own JSON 401 without a
session), an 11 MB one still stops at nginx.

The gateway upload route is unauthenticated like `.../auto` (no
service-to-service auth on the platform yet; reachable through the UI's
`/api` proxy like `.../auto`) - closed by the platform-wide authorization
task, not piecemeal.

**Gateway** (`apps/device-service`). A resource whose profile attributes
say `mqttPayload: "media"` (`mediaExtension`, default `jpg`) gets its
`state` payload uploaded (`DEVICE_MEDIA_UPLOAD_URL` =
`http://api:${API_PORT}/media/edgex`, `DEVICE_MEDIA_UPLOAD_TIMEOUT_SECONDS`)
and the returned id cached (for `Read`) and pushed (section 80) as the
value - the blob never enters EdgeX. `transport.Pusher.Bind` now also
receives the resource's attributes. Retained media payloads are ignored
(a frame from an earlier session - re-uploading on every reconnect would
duplicate it; **media nodes must not publish retained**); `Bind` drops a
raw frame cached before the media binding existed; a failed upload is
logged and pushes nothing (last good value kept). One message per image
(section 79's 4 MB broker packet limit), no chunking protocol.

**Library**: new `devices/standalone/sensor/image-caster` (profile
`Rasbora-ImageCaster`, resource `Image`, String, `mqttPayload: media`,
loaded copy in `apps/device-service/res/profiles/`). Device rows use
`capabilities: { edgexResource: "Image", readOnly: true, media: true }` -
the new `capabilities.media` flag tells the UI it's a media device.

**UI**: generic `components/files/` - `FileTable` (thumbnail + date +
caller columns + delete, on `TablePagination`/`useServerPaginatedList`),
`FilePreviewModal` (image + date + caller content; `overlay` slot
positioned over the image, for the AI Analyzer's boxes later),
`FileUploadButton`. First consumer: `views/devices/DeviceMediaTab.jsx` -
a **Media** tab in a media device's expand row (between Value and Info):
latest image (the live value), "Upload image" while simulated, stored
history with preview and delete. `api.listDeviceMedia/deviceMediaUrl/
deleteDeviceMedia/simulateDeviceMedia` in `api/client.js`.

Live-verified on the aquarium stack with temporary devices (removed
afterwards, incl. their Media Store dirs): a real 103 KB JPEG published
with `mosquitto_pub -s` on a physical image-caster's state topic was
stored byte-identical (sha256 match), the device's value became its id,
`GET .../media/:id` served it as `image/jpeg`, and a second frame arrived
on `nexus.events` as `device-push` with its new id; the simulate upload
stored the file and set the value (401 without a session); delete
removed the entry. The Media tab itself was built and lint-clean but not
clicked through in a browser (login required). Tests: `fileStore.test.ts`,
`internal/transport/mqtt/media_test.go`.

**Plugin files and guarded plugin routes** (2026-10-11, first user: the
aquarium photo gallery). A plugin's own files (not a device's) go into
the same Media Store under `pluginMediaScope(plugin, ...key)` =
`plugin-<plugin>/<key...>/`, never mixed with the `device-<id>` scopes.
`ApiPluginContext` now also passes `requireAuth` (the core route guard -
`request.user` is the session's user after it), `media.pluginScope`,
`media.extensionForMimeType` and `media.maxFileBytes` (for the plugin's
own multipart limit - @fastify/multipart's default is 1 MB), and
`logCommand` (a plugin route that changes a process's config records it
in Logs > Commands like the core config route does).

## 82. AI layer + AI Analyzer process kind + CORE Library process loading (AI Analyzing Camera, stage 4)

(2026-10-17: the provider now comes from the AI connections - section "AI Assistant" -> "Connections and clients" at the end; `getVisionProvider()` is async and returns the default connection's client.)

2026-09-26, stage 4 of the AI Analyzing Camera plan: the camera's whole
software side, running today on simulation (hardware still being built).

**CORE Library process kinds are now loaded everywhere** - the Library's
own `devices/processes/<kind>/` ships all three parts and every project
picks them up with no copying: `process.ts` by the orchestrator
(`processPlugins.ts`, new `BUILTIN_DEVICES_DIR`, `devices/` now copied into
the orchestrator image like the api's), `api.ts` by the api (already the
case), `ui/register.js` by the UI (new glob in `pluginProcessTypes.js`).
Order: the project's own `plugins/` first, then the Library; **a project
plugin overrides a Library kind of the same name** (Library copy skipped
with a warning) - found live: aquarium carried an unrenamed copy of the
`example-threshold-monitor` template, and making the duplicate fatal
crash-looped its orchestrator. A duplicate within one source is still an
error.

**AI layer** (`apps/api/src/ai/`) - `vision.ts`: provider-agnostic
`analyzeImage({image, mimeType, instructions, prompt, schemaName,
schema})` -> `{output, model, usage{input,output,total tokens},
latencyMs}`; `getVisionProvider()` returns null when unconfigured (no
key). `openaiVision.ts`: `openai` npm (v7, same client family as
ai-job-analyzer), Chat Completions, strict `json_schema` response, image
as a base64 data URL, `maxRetries: 0`. Config (`.env`): `AI_PROVIDER`,
`OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-4.1-mini` - budget over
quality, user decision), `AI_REQUEST_TIMEOUT_MS`, `AI_IMAGE_MAX_SIDE`
(1536 - the copy sent for analysis; the original is kept). Token usage is
recorded and shown, **never counted or limited** (user decision).
`images.ts`: `resizeJpeg` on `sharp` (prebuilt musl/arm64 binaries) for
thumbnails (`MEDIA_PREVIEW_MAX_SIDE`) and the AI copy.

**Plugin context** (`apiPlugins.ts` `ApiPluginContext`) now also carries
`media` (Media Store), `ai` (`getVisionProvider`, `imageMaxSide`),
`resizeJpeg`, `previewMaxSide` - Library/project api.ts files use these
instead of reaching into apps/api.

**Library additions**: `devices/standalone/indicator/result-receiver`
(String, written whole), `devices/nodes/ai-camera` (node.yaml `bus: mqtt`,
docs incl. firmware behaviour table and `wiring.md`),
`devices/processes/ai-analyzer` (process.ts + api.ts + ui/, docs).

**ai-analyzer** (see its own `docs/README.md` for the full contract):
- process.ts: `onDeviceEvent` on the image device, only for fresh captures
  (`source` `device-push` or `api` = simulated upload - never a re-read, so
  an old frame is never re-analysed), duplicate ids dropped; the analysis
  runs **detached** from the hook in a per-process queue (it takes seconds
  and the hook shares the process lock with the tick - holding it would
  stall the tick). Writes `{"imageId","status","text","found":<count>}`
  to the result-receiver. WEM: failure -> Error until the next success;
  targets found -> one-shot Message (`found_<mediaId>`, never
  auto-resolved); > 200 stored images -> persistent Warning (count every
  10 s). Live metrics `analyzing/lastMediaId/lastAnalyzedAt/lastError/
  imageCount` drive the panel.
- api.ts: `POST /ai-analyzer/:id/analyze` (idempotent - `result.json`
  exists = done, never billed twice) writes `preview.jpg`, sends the AI
  copy with the active Target objects, validates returned ids against
  them (invented ids dropped, boxes clamped to 0..1, names snapshotted),
  stores `result.json` (`status, text, found[{id,name,box}], model,
  latencyMs, usage, error, analyzedAt`); `GET .../images` (paging, search
  over text + object names, date range, found yes/no, status, targetId);
  `GET .../stats`; Target objects CRUD - each change one atomic SQL
  statement on the process config (limit 100, text <= 50, ids from
  `nextTargetId`, never reused).
- UI: Last image (image + red SVG boxes + text/objects/model/latency/
  tokens, follows new analyses via live metrics), Images (FileTable +
  filters + preview with boxes + delete), Target objects (add, click-to-
  rename, active switch, delete, search, paging).

**Aquarium instance** (`rasbora-aquarium`): node `ai-camera-01`
(`simulated = true`), physical MQTT image-caster/result-receiver + `-sim`
virtual twins (`extra-res/devices/ai-camera-devices.yaml`), process "AI
Analyzer" (migration `021_seed_ai_camera.sql`).

**Multiple instances + box accuracy (2026-09-26, user review).** A target
visible several times (bottles, birds, chips) got only one box - api.ts
dropped repeated ids as duplicates, and the prompt didn't ask for every
instance. Now: one `found` entry per visible instance (same id may
repeat), the prompt demands a separate entry per instance and a tight box;
the UI groups them for display ("Bottle x3"), the camera's `found` is the
instance count, the WEM Message reads "Found: Bottle x3". Box **accuracy**
was also examined on the user's own images: gpt-4.1-mini localizes only
roughly, and a prompt experiment with 0-1000 corner coordinates
(x1,y1,x2,y2) did not improve it (placements stayed off, some worse) - a
model limitation, not a prompt one, so the 0..1 x/y/w/h format was kept.
Better boxes would need a stronger (costlier) model or a dedicated
detector - deliberately not done (budget first, "not critical").

Live-verified on the aquarium instance with a real OpenAI call: simulated
upload of a tomatoes photo -> preview + analysis in ~4 s ("whole and
sliced tomatoes on wood", target "tomato" found with a box, 678 tokens) ->
result-receiver value written -> "Found: tomato" Message; a guitar photo
-> no targets; every images filter, and targets add/deactivate/delete/
validation/id-never-reused, checked through the API; exactly one analyze
call per capture. Test images/targets removed afterwards. The panel was
built and bundles, but not clicked through in a browser (login required).

## 83. ai-camera firmware (AI Analyzing Camera, stage 5)

2026-09-26, the last stage of the AI Analyzing Camera plan:
`devices/nodes/ai-camera/firmware/` - ESP32-CAM (AI-Thinker) + OV3660,
PlatformIO + Arduino-ESP32 2.0.x (ESP-IDF 4.4, pinned via
`espressif32@^6.9.0`). **Compiles** (built in a throwaway
`python:3.11-slim` container with a cached `nexus-pio-cache` volume: RAM
15.6 %, flash 35.9 %, no warnings in its own sources) - **not flashed or
run**, the hardware is still being assembled. See its `README.md`.

- MQTT through ESP-IDF's own esp-mqtt (bundled with the core), not
  PubSubClient: a whole ~0.5-1 MB QXGA JPEG goes out as one QoS 1,
  non-retained message on `nexus/<node>/image-caster/state` (sections 79,
  81 - the gateway uploads it to the Media Store). Results arrive on
  `nexus/<node>/result-receiver/set`; retained `online` / Last Will
  `offline` on `nexus/<node>/status` (the reserved status topic,
  section 79 - not consumed by Rasbora yet).
- Captive portal (WiFiManager) + NVS for WiFi / broker host+port / node
  id; mDNS discovery deferred to the authorization task (user decision).
- State machine = the behaviour table in `devices/nodes/ai-camera/docs/
  README.md`. **Result correlation refined:** the plan said the camera
  accepts only the result whose `imageId` matches its frame, but the id
  is assigned by Rasbora after the frame arrives - the camera can't know
  it. Instead the camera accepts a result only while Processing, and the
  timeouts are ordered so the answer always comes first (NE AI request
  <= 25 s, camera 30 s); anything arriving outside Processing is ignored.
- Buzzer on GPIO3 (U0RXD) re-pinned as an output after `Serial.begin` -
  serial log stays on TX; result hand-off from the MQTT task to `loop()`
  through a FreeRTOS mutex (a critical section can't allocate a String).

## 84. Host timezone (`TZ`) - "now" is the server's local time

Added 2026-09-26 (found live on aquarium: the Control tab's power
numbers matched the day plan at UTC while the browser's time marker sat
at CEST - 2h apart). Containers run in UTC unless told otherwise, so any
wall-clock logic (minute of day, day of week/month/year) silently used
UTC instead of the local time of the machine next to the hardware.

- `.env` `TZ` (IANA name, e.g. `Europe/Tirane`) - **required** for
  `api`/`orchestrator`: docker-compose sets `TZ: ${TZ:?...}` there and
  refuses to start without it (other services get it through
  `env_file`). Same in `templates/target-project`; `make new-project`
  fills it from the host (`timedatectl`, then `/etc/timezone`).
- Must be the env var, not a bind-mounted `/etc/localtime`: the Alpine
  images have no zoneinfo, and Node/ICU then misidentifies the mounted
  file (tested: resolved to `Europe/Brussels` and still printed UTC
  time). Node's bundled ICU handles `TZ` by itself. `date` inside the
  containers (busybox, no zoneinfo) still prints UTC - expected, Node is
  what matters.
- UI rule: server-side "now" wins. A panel showing something tied to
  the current time takes the server's minute/date from the process's own
  live metrics (aquarium's Control tab: `serverMinute`/`serverDate`),
  not from the browser clock. Absolute timestamps (logs, media) are
  unaffected - they are instants, shown in the viewer's locale.
- `rasbora-smart-home` (reference-only) not changed - its compose
  doesn't require `TZ`, so it keeps running in UTC until updated.

## 85. Dashboard content extension point (minimal)

Added 2026-09-29 for the aquarium info panel. `apps/ui/src/
dashboardRegistry.js`: a target project's `plugins/*/ui/register.js`
calls `dashboardRegistry.register(Component)` and the Dashboard page
(`views/dashboard/Dashboard.jsx`) renders that component instead of its
placeholder. One slot, last registration wins - deliberately the
minimum; the full "Dashboard widget host" (several widgets, layout,
per-user choice) is still an open design topic. A UI-only plugin
directory (just `ui/register.js`, no `process.ts`/`api.ts`) is fine -
the orchestrator/api loaders skip it.

## 86. PrecisionRoundGauge - detailed gauge in the visual elements library

`apps/ui/src/components/indicators/PrecisionRoundGauge.jsx` (2026-10-01),
next to StatusIndicator/BuzzerIndicator (section on elementary visual
components). First drawn for the aquarium info panel, moved here when
that panel switched most of its gauges to a simpler, more readable one -
kept for places that need precision and fine divisions.

- 240-degree scale, 40 fine ticks (every 5th major) colored by zone:
  green inside the warning limits, yellow between warning and error, red
  beyond error. `limits: { min, max, errLow, warnLow, warnHigh, errHigh }`,
  any limit may be null (one-sided scales, e.g. "days left" red only at
  the low end).
- Needle, value with unit, label; rim turns yellow/red and the value red
  in that zone; `state` 'absent'/'inactive' renders muted grey.
- Renders an SVG `<g>` at (x, y) with radius r - place it inside your own
  `<svg>`. Also exports `zoneAt(value, limits)` and its palette constants.

`RoundGauge.jsx` (2026-10-20, beside it) - the readable sibling: a white
dial, bold zone segments by the same `limits` (`zoneAt`), the rim coloured
by the value's zone, a big value; optional `inner` - a second, smaller
scale with its own needle and value in its own colour (two related
readings: flow / return, heat / electric). Also an SVG `<g>` at (x, y).

**Agents: when a task needs a gauge/scale anywhere in the UI, offer this
component to the user as an option** (alongside any simpler variant the
target project has - e.g. rasbora-aquarium's `SimpleRoundGauge`, now
used for every gauge of its info panel: bold zone segments sized by
the limits over ~209 degrees, big value, length-fitted label). More
specific gauges are expected to join this library later.

## 87. Node -> parent Node (modules of a fleet), and the "no name-based coupling" rule

2026-10-09 (AGENTS_TO_DO.md, aquarium planning). Rasbora is built
for a fleet: one orchestrator (Pi) serves several independent groups of
equipment on one (later: segmented) bus - e.g. a building with access
control, HVAC and three aquariums of different configurations. A group
is built from modules: one base node plus optional nodes that only make
sense together with it (an aquarium's Aquarium Control + its CO2,
dosing, sensor and light nodes). Some modules may also run alone (a
light with no Aquarium Control).

**Relation by id.** `nodes.parent_id` (migration 1690000000056) - the
base node an optional node is attached to; null = autonomous.
ON DELETE SET NULL, no self-reference (check constraint), loops rejected
by the route. Which node TYPES may be parents is declared by the child
type's own `node.yaml`:

```yaml
parents:
  - aquarium-control
```

synced by the Library walk into `library_items.parent_types`
(libraryCatalog.ts, next to `supports`). A type with no `parents:` list
attaches to nothing.

- `PATCH /nodes/:id/parent {parentId|null}` - validates existence, the
  child type's `parents:`, and loops; pushes the node event like the
  other node PATCH routes.
- `GET /nodes` rows carry `parent_id`, `parent_name`, `parent_types`;
  orchestrator `NodeRecord` carries `type` and `parent_id`.
- UI: Node Settings popup - "Attached to" select, shown only when the
  type declares `parents:`, candidates = nodes of those types. Nodes list
  shows "Attached to <name>" under the node name.

**Rule for every process, plugin and seed (core and target projects)**:
never find a node, device or process by its display name, by "the first
row of kind X" (`WHERE kind = ... LIMIT 1`), or by an EdgeX device name
in runtime code. Address by id: a process gets its devices as ids in its
own `config`, its node via `processes.node_id`, related nodes via
`nodes.parent_id`; a route serving one of several processes of a kind
takes the process id as a parameter. Seeds may look rows up by
`seed_key`/`edgex_device_name` (that is what those anchors are for), and
EdgeX device names of a new instance carry the instance's own seed key
(`<seed_key>-<device>`), so a second instance never collides.
System singletons (data-logger, heartbeat-control - one per installation
by design) are the only accepted `WHERE kind = ...` lookups.

**CAN addressing per device.** A profile's `canId` is per device type,
but a device's transport may override it (`canId`, `byteOffset`,
`prefix` - device-service `transport/can/config.go`, 2026-12-06): two
nodes of one type on a bus use the same profile with their own IDs (the
aquarium's light node: heartbeat 0x320 instead of the shared 0x301).
Still open: a per-node bus address in `nodes.bus_config` that would
derive the IDs instead of listing them per device.

**`/log-messages?processIds=1,2,3`** (2026-10-09) - messages of several
processes at once (`listProcessMessages` `processIds`, ANY), for a
target project's dashboard of one group of equipment. Its Logs tab shows
only that group's processes, found by id.


## 88. Batch device read - `POST /devices/values`

2026-10-10. Processes that read many devices every tick did one
`GET /devices/:id` each - each one a core-command -> EdgeX round trip.
That is about 68 reads per second on the aquarium stack, too much for a
Raspberry Pi.

**Route.** `POST /devices/values {ids: number[], maxAgeMs?}` returns
`{values: {[id]: {value, at, source}}}`. Unknown ids are left out.
Rows come from one SQL query; cached readings and Dual Devices Model
states come from one Redis MGET
(`dualDevicesModel.getCachedBatch`). Where each value comes from:
- **An actuator** (not readOnly) gives its DDM active value, i.e. what
  was commanded (AUTO, or a manual override): `source: "state"`,
  `at: null`.
- **A sensor whose cache IS its source** gives the cached reading. That
  is a sensor on a virtual EdgeX device (`backend: virtual`, or a node's
  simulated twin) or one with no EdgeX backend: every write to it goes
  through `publishReading()`. `source: "cache"`, `at` = when it was
  written.
- **A physical sensor** gives the cached reading while it is younger
  than `maxAgeMs` (env `DEVICE_VALUES_MAX_AGE_MS`, default 5000).
  Otherwise the route reads it live from EdgeX and caches it
  (`dualDevicesModel.cacheReading`: `state:{id}` only, no bus event).
  `source: "edgex"`.
- **A cache miss or no DDM state yet** falls back to EdgeX too. A
  failed read gives `source: "error"`, `value: null`.

**Clients.** Orchestrator `apiClient.getDeviceValues(ids, maxAgeMs?)`.
Target-project plugins call it once per tick for everything they need,
falling back to single reads on an older core.

**Measured** on the aquarium stack: single `GET /devices/:id` went from
1357 to 224 per 20 s, and edgex-core-command CPU from ~13 % to ~6 %.
The remaining single reads come from processes not converted yet
(control-node, weather-control, the light's heartbeat/button counters)
and the UI.

## 89. User avatars: role + name tooltip, "read by" avatar (2026-10-11)

- **Tooltip.** Every user avatar's title is the role and the name -
  `userTitle(user, suffix?)` in `utils/format.js` (e.g. "Administrator
  Anatolii Semochko", or "... · read Today, 01:14 PM"). Role labels:
  `ROLE_LABELS` (`admin` -> Administrator); no role -> "User". Used by
  the header avatar, the users list, Logs > Commands (actor), Logs >
  Processes and the notification center (read by), and target projects
  (the aquarium's author avatars).
- The avatar data now carries `roles`: `GET /users/directory` and the
  log messages' `hidden_by_user` include them.
- **`components/ReadByAvatar.jsx`** - who marked a WEM message as read,
  shown in place of its X button: as wide as the button
  (`ICON_BUTTON_WIDTH`, exported by `IconButton.jsx`) with the avatar
  centered, so read rows' avatars line up with unread rows' buttons.
  Used by the notification center (the avatar was pushed to the right
  before) and the aquarium dashboard's Logs tab.
- The `simulator` account is protected like `system` and seeded by a
  migration (section 13).


## Message group active state: levels (2026-10-14)

`GET /message-groups/active-state` also returns `errorLevels` /
`warningLevels` - the distinct levels of the group's active messages
(`log_messages`, unresolved, of the member processes); a flag without an
active message of its type counts as `[1]`. Processes can raise real
levels 1-4 now (the aquarium's Settings -> Messages); a buzzer's alarm
plan (`determineAlarmPlan`) takes the highest active level. Additive -
the old fields are unchanged. Also: GET `/logs/commands` takes
`processIds` (comma-separated) - one aquarium's change log.

## Sub-tabs - `src/components/SubTabs` (2026-10-15)

One sub-tab strip for every plugin: the standard `btn-group` (as the
logs' type filter) of small secondary buttons - icon + label, the open
one filled, the others outlined. `size`: "sm" (the default for now) or
"md" (a regular `btn` - rasbora-aquarium already; the whole app is to
move to "md", then it becomes the default - AGENTS_TO_DO "На потім"). `SubTabs({tabs: [{key, label, icon?, badge?}], tab, onChange})`,
`activeSubTab(tabs, tab)`, `SubTabIcon` - the 24 x 24 line-icon box the
items' icons share. A host with a fixed tab strip and a scrolling
content renders an empty element under its strip and wraps the content
in `<SubTabsHost target={element}>`: the strips inside are portalled
there and don't scroll with the content; without a host (a page) the
strip is drawn in place. Used by rasbora-aquarium's Service popup and
its light panel.

## Process events - log only, never active (2026-10-15)

`POST /processes/:id/events {entries}` (orchestrator `apiClient.logEvents`,
api `processMessages.logEvents`): one-shot reports a process wants in the
log but not in its active WEM list - a routine "5 ml dosed" would
otherwise sit as an active `message` until someone dismisses it, filling
the process's row and the Processes page with green entries that say
nothing is wrong. Written as `type: "message"` rows already resolved:
Logs (New / All) and the unread counter see them; the active list, the
Dashboard tab and the public-state cache don't. Idempotent per code (a
code already logged for the process is skipped). A notice that asks for
an action stays a `syncMessages(..., "message", ...)`.

## Dashboard cards - the Dashboard's tree (2026-10-16)

One tree for the whole system (`dashboard_cards`, migration 058; api
`routes/dashboardCards.ts`): a card is a folder (its children as blocks or
a list - `layout`), an avatar (a block - the component's picture, opening
the component on the whole page) or a component (the component itself,
drawn at the level's full width under its blocks, its title over it) -
the last two with `component_key` + `process_id` (a named process
instance; null - a system component); ordered by `position` among its
siblings (migration 100, 2026-10-29: the former "component" card is the
avatar - a target project's seed written before it that inserts
'component' converts its own rows after it, as the demo's 036 does). GET - any signed-in user; edits - admin only (POST,
PATCH incl. a move to another folder with a cycle check, DELETE with the
subtree, POST `/:id/move {up|down}`).
- Components: `dashboardRegistry.registerComponent({key, title,
  processKind?, Component, avatars?, description})` (src/dashboardRegistry.js;
  avatars - section "Dashboard: avatars ..." below);
  `availableComponents(processes)` - one per named process of the kind, a
  system one once. The core's own (builtinDashboardComponents.js, lazy):
  Processes, Nodes, Live events, Logs; process-bound - Resource monitor,
  Weather. `register(Component)` stays: the page shows it while the tree
  is empty.
- Service -> Config -> Dashboard (views/service/DashboardConfigTab.jsx):
  browsed like the Library - `components/UpBreadcrumb` (the up arrow and
  the path, shared with the Library), one level listed, a folder's name
  (a link) opens its level; actions up / down, edit, delete. Add / edit -
  a popup, a new card's fields empty: title, folder, layout / component
  (grouped by process), `view` (fit-height - scaled to the visible height,
  no vertical scrolling; fit-width - the visible width, scrolling
  sideways), `preview` (auto - the component's own, else a scaled copy;
  scaled).
- Dashboard page (views/dashboard/Dashboard.jsx, routes `/dashboard`,
  `/dashboard/:cardId`): a level's cards, breadcrumb, a component card's
  preview / scaled copy, the component on the page by its view. The root
  level is blocks (no setting yet).
- **Access**: which cards a person sees - the role's Dashboard list and the
  rights on the card's object (`routes/dashboardCards.ts` `visibleCards`;
  see the access section).
- Icons: `src/dashboardIcons.js` - the card icons (`dashboard_cards.icon`
  = a CoreUI icon key; `cardIcon(card)` - its own, else the folder /
  component default); a folder's icon is picked in its popup. On the page
  a folder is a card (border, background, divider) with its icon; a
  component has no border, background or divider - its preview (own or a
  copy of the component) drawn at 1400 px and scaled to fit the block
  whole, centered (Dashboard.jsx `FitBox`).
- Lists (Library, the Dashboard config - both tables): folder names blue and bold without underline,
  item / DNP names bold.
- "fit-height" (Dashboard.jsx `FitHeight`): the component drawn at the
  page's width, scaled down (never up) to the height left above the
  footer, centered - measured live (ResizeObserver, window resize); the
  window's height is the small viewport (100svh), not innerHeight, which
  grows as a phone's toolbar hides on a scroll (2026-12-13).
- A component card's own parameters (`dashboard_cards.params`, migration
  084, 2026-10-21): a component declares them in the registry (`params:
  (process) => [{ key, label, required, hint, options }]`), the card popup
  offers them as selects, the component gets `params` beside `process` -
  one part of a process on its own card: `heatingControl.room` (a room -
  its fan coil, `nodeId`), `energyField.meter` (a sub-meter, `nodeId`).
- The overviews (2026-10-29) - components made for a folder's full width
  under its blocks: `energyField.overview` (EnergyOverview.jsx - three
  columns: the generation over the grid, the Energy Ledger the field's
  `ledgerProcessId` names - its card picture, the batteries over the
  consumption; the flows between them in the scene's colours and
  directions; narrow - one column) and `heatingControl.overview`
  (HeatingOverview.jsx, a system component - every heating system the
  person sees together: the outdoor air, one heat pump, one tank, one fan
  coil, the heat's flows yellow while heating, blue while cooling; powers
  and energy summed, temperatures averaged, the COP the heat over the
  electricity, the modes counted); its look accepted 2026-11-17.
- Known limits: a folder of component cards draws every scaled copy live
  (e.g. ten aquarium scenes at once).

## Time series - TimescaleDB (2026-10-16)

One store for logged values (migrations 060, 061; api `timeSeries.ts`,
`routes/series.ts`; orchestrator `processes/seriesLogger.ts`). The
postgres image is `timescale/timescaledb:2.17.2-pg16` with
`shared_preload_libraries=timescaledb` (this repo's and the template's
compose); without the extension the migration makes plain tables and
queries bucket the raw points.
- `series` - `key` (`device:<id>` | `process:<processId>:<valueKey>`),
  name, unit, `kind` (gauge - averaged; counter - only grows, consumption
  = the sum of its positive steps; state - a step value, weighted by
  time), the policy: `mode` period / change / off, `period_s`, `deadband`,
  `max_interval_s` (change mode: a point at least this often; default
  1 h), `stale_s` (an older reading is not logged).
- `samples(series_id, t, v)` - a hypertable (7-day chunks); continuous
  aggregates `samples_hourly` / `samples_daily` (v_avg, v_min, v_max,
  v_last, n) with refresh policies, real time (061 - the newest
  unmaterialized hour / day comes from the raw points).
- Reading (`querySeries`): the bucket `max(60 s, range / points)` picks
  the source - raw under an hour, hourly under a day, daily above - so a
  year's chart reads a few hundred rows; gauge - the n-weighted average,
  counter - the last value, state - time-weighted from the raw steps.
  `consumption` - counter rise / state integral in hours (W -> Wh) /
  gauge average.
- Routes: `GET /series?processId|deviceId`, `POST /series/declare
  {processId, items}` (creates with the declared policy; an existing
  series only gets name / unit / kind refreshed), `PATCH /series/:id`
  (session; validated), `POST /samples {rows}` (one INSERT),
  `GET /series/data`, `GET /series/consumption`. Plugins get
  `context.series` ({query, consumption}). UI client: `listSeries`,
  `updateSeries`.
- Writer: the Data Logger process (`runDataLogger` runs `logSeries()`
  first): series list cached 30 s; device values in one batch read,
  process values from `metrics.values[valueKey]`; period windows written
  at the window's start; one `POST /samples` per run. A process publishes
  its loggable values in `metrics.values` and declares them.
- Follow-up: the per-device Data Logger (`log_device`,
  `data_logger_controls`, section 32) is still separate - to be unified
  with series.

## Change events - caches dropped at once (2026-10-16)

A cache is dropped the moment what it holds changes, not after its TTL
(rasbora-aquarium AGENTS_TO_DO.md item 10 / 9g).
- Postgres: migration 062 - `notify_change(ignored...)`, an AFTER
  INSERT / UPDATE / DELETE row trigger: `pg_notify('entity_changes',
  {table, op, id})` on commit, whoever wrote the row (a core route, a
  plugin's SQL, a migration); an UPDATE that changed only the ignored
  columns (and `updated_at`) sends nothing. Watched: `processes`
  (ignoring `dashboard_flagged_at`), `nodes` (`last_heartbeat_at`,
  `health`), `devices`, `series`, `library_items` (`last_synced_at`). A
  target project watches its own tables with the same function
  (`CREATE OR REPLACE TRIGGER ... EXECUTE FUNCTION notify_change()`).
  Measured: no notification in steady state (30 s, 10 aquariums).
- api `entityChanges.ts`: `LISTEN entity_changes` on its own connection
  (reopened after `ENTITY_CHANGES_RECONNECT_MS`); each change is emitted
  locally (`entityChanges.on("change")` - e.g. devices.ts' audit policy
  cache) and published as `<table>.<id>.changed` (messaging.ts
  `ChangeEventEnvelope`: domain = table, entityId, op). After the LISTEN
  connection opens - `all.all.changed` op `resync` (changes may have been
  missed). `announceChange(table, id)` - a change held outside Postgres
  (a process's ON / OFF status, Redis - routes/processes.ts action).
- orchestrator: `busEvents.ts` (was deviceEvents.ts) - one queue for
  `device.*.updated` (readings -> onDeviceEvent) and `*.*.changed` ->
  `changeEvents.ts` `onEntityChange(tables, listener)`; a resync (the
  api's, or this subscription (re)opened) reaches every listener. Plugins
  get `ctx.onEntityChange`. The seriesLogger's series list follows
  `series`. TTLs stay only as the last safety net (minutes).
- `tickProcesses.ts`: the process list the tick fetched (with live
  metrics / status) - the runners (heartbeat control, the series logger),
  the device event dispatcher and the plugins (`ctx.tickProcesses()`) read
  it instead of a second `GET /processes`.
- The UI gets the change events too (the gateway forwards `#`); nothing
  consumes them yet (Live events shows them).

## CAN transport: a re-plugged adapter is reopened (2026-10-16)

device-service `internal/transport/can`: a USB CAN adapter re-plugged (or
`can0` moved into the container's namespace again) comes back under the
same name with a NEW kernel index - the open socket stayed bound to the
gone one and every write failed "no such device or address" until the
service was restarted (the control node then lost Rasbora's pulse - its
yellow LED). Now `ensureBus` reuses a connection only while it still
reaches the interface (`busConn.stale`: the reader died, or
`net.InterfaceByName(name).Index` differs from the socket's `Ifindex`) and
reopens it otherwise; a failed send marks it dead, reopens once and
retries. The cached frames are carried over (each with its true receipt
time). `make attach-can-bus` after a re-plug is still needed (it moves the
interface into the container) - no device-service restart any more.

## Message subject (2026-10-16)

`log_messages.subject` (migration 063): what part of its process's domain
a message is about - a key the project defines (an aquarium's service:
`heating`, `co2`...), null - the process as a whole. A process sends it
with the message (`MessageInput.subject`, api processMessages.ts and the
orchestrator's apiClient): stored on insert, updated with level / text,
written for events too, and carried in the public state's active messages
(`ProcessPublicMessage.subject`) - a UI groups messages by it instead of
matching their codes.

## Process config schemas (2026-10-16)

`apps/api/src/configSchemas.ts` (ajv): a process kind's config schema
(JSON Schema) registered by its API plugin
(`ApiPluginContext.registerConfigSchema(kind, schema)`).
- `PATCH /processes/:id/config` checks the sections sent against it - 400
  `{error, problems}` (a stored config older than its schema doesn't block
  other edits); a kind without a schema is not checked.
- `GET /process-kinds/config-schemas` - the kinds that have one;
  `GET /process-kinds/:kind/config-schema` - the schema (types, limits,
  defaults, descriptions) - for UIs and the coming AI assistant that
  configures DNPs.

## Config section stamps and process commands (2026-10-16)

Migration 064 (rasbora-aquarium AGENTS_TO_DO.md tech debt 6):
- `processes.config_stamps` `{section: {at, by}}` - kept by the trigger
  `stamp_config_sections` on EVERY config write (a route, a plugin's SQL, a
  migration) for each top-level section that really changed; `by` - the
  transaction's `nexus.actor` (the config route sets it), null otherwise.
  `PATCH /processes/:id/config` takes `$seen: {section: at}` (not a config
  field): a section changed after the editor's stamp - 409 (who, when);
  a section sent without one - not checked. The answer carries the new
  `stamps`. UI errors carry the HTTP `status` (client.js request).
- `process_commands` - one-shot commands kept out of the config:
  `POST /processes/:id/commands {action, params}` (session; logged as
  log_command action "command"); pending ones (not older than
  `PROCESS_COMMAND_TTL_MS`, default 10 min - never applied late) come with
  GET /processes (`commands`) - the tick's list, no request of their own;
  the process reports `POST /processes/:id/commands/:commandId/done
  {result}` (orchestrator apiClient.completeCommand). UI client:
  `sendProcessCommand`. `/logs/commands?action=` takes several, comma-
  separated.

## EdgeX's first start on a small computer (2026-12-29)

- `ALL_SERVICES_SERVICE_REQUESTTIMEOUT` (`.env` `EDGEX_REQUEST_TIMEOUT`,
  300s) in every `docker-compose.edgex.yml`: with EdgeX's 5s the
  device-service's one request with all its devices timed out on a
  Raspberry Pi 4, the service exited and registered them again - duplicate
  devices in core-metadata and, from their late events, a crash of
  device-sdk-go 4.0.2 (an event before its profile cache exists). Goes into
  core-keeper on a fresh stack only; a running one - PUT
  `edgex/v4/core-common-config-bootstrapper/all-services/Service/RequestTimeout`.

## DNP API and project migrations (2026-10-16)

- `extraMigrations.ts`: a target project's own migrations
  (`EXTRA_MIGRATIONS_DIR` - its migrations/ mounted into the api), each
  applied ONCE with psql (in the api image - a file may use \gset / \if)
  and recorded in `extra_migrations` (name, sha256); a recorded file
  changed since - "changed", never re-run. Applied at every api start
  before it answers (2026-12-29; was after `listen` - on a Raspberry Pi a
  fresh database took 63 s and the processes ran on half-configured devices
  meanwhile; a failed migration is logged, the api starts anyway) - they come with a deployment (the 2026-10-16 setting
  `dnp.migrations.apply` and the Service -> Database -> Migrations card were
  removed 2026-10-17, migration 067; what an AI agent installs goes through
  its Install level). Replaces the one-off `migrate-extra` container.
  After a batch applied any, the api plugins hear of it
  (`onProjectMigrationsApplied` in their context - see "Several project
  roots" below).
- `system_settings` (migration 065) - a typed key/value table, empty now.
  `library_items.version` - a DNP's version from library.json (optional,
  "0" unset; compared once DNPs get updates).
- `routes/dnp.ts` (admin): `GET /dnp` (the catalog's DNPs with versions,
  the project's code plugins - api / process / ui, `plugin.json`
  {version, description} optional - and the kinds with a config schema),
  `GET /dnp/migrations` (core + project), `POST /dnp/migrations/apply`.
- Nodes / devices through the API - "Device Registry writes" below.

## Dashboard: avatars, taller cards, fit-width (2026-10-16)

- The custom: a DNP brings, beside its Dashboard components, their
  versions adapted to the Dashboard - first the card's picture, its
  avatar: `registerComponent({..., avatars: [{key, title, Component,
  fit?}]})` (dashboardRegistry.js; `Preview` is gone). An avatar fills the
  card's picture block itself (on an unframed card - `frame` "none" - it is
  drawn at its natural size and scaled to the block's edges, StretchBox,
  2026-10-23; on a framed one - as it is, only shrunk when larger than the
  block; scaled by CSS `zoom`, not a transform - 2026-10-30: a transformed
  picture's text shimmered beside the cards' animations on a GPU; its place
  on whole pixels, no pointer events inside; its natural size measured at
  `zoom: 1` by offsetWidth / offsetHeight - 2026-12-13: measured through the
  zoom and divided by it, it looped on an iPhone, Safari's zoom not being
  Chrome's, the pictures appeared and vanished, texts doubled); a `fit` one is a full view scaled into it (FitBox, its offsets on whole pixels). A card's `preview` (migration 066 - any key): "auto" (the first
  avatar, else a scaled copy), "scaled", or an avatar's key; Service ->
  Config -> Dashboard -> a card's "Avatar". The core's: Resource monitor -
  `chart` (its live chart only, ResourceMonitorAvatar - the history hook
  `useResourceHistory` shared with the panel); Weather - `picture` (a
  static sun / cloud / rain / thermometer SVG, transparent, WeatherAvatar).
- The cards 20 % taller (picture block 10.8 rem), a folder's icon 6.6 rem.
- fit-width: the component is laid out in the visible width (was its
  natural width - a wide part, e.g. a table, pushed the rest out of view);
  what can't shrink scrolls sideways.

## AI Assistant (2026-10-17)

The Rasbora AI Assistant: a person picks an entity (the whole system or
a DNP instance) and a work type and talks to an agent that reads the
system through tools, proposes changes within its access levels, runs on a
calendar and reports to the developers. The same tools are served over MCP
to any external agent. History of the decisions - iot `AGENTS_TO_DO.md`
chronology (AI Assistant).

### Authors and accounts

- `ai-agent` - a protected account (migration 067; routes/users.ts
  `PROTECTED_USERNAMES`), the author of what an agent applies on its own
  (an Auto access level); its password is random, never stored. Its rights
  (2026-11-12, migration 110) - its own roles, like an MCP account's: the
  role "AI Assistant" (`ai-assistant`, built in, every object configured, no
  system section), narrowed on Users -> Roles or replaced on the account
  (Users - `agent: true`; never `admin` / `system` - routes/access.ts). The
  built-in assistant runs with its principal (`ai/agentAccess.ts`
  `aiAgentPrincipal`): reads what the roles see (`principalScope`), proposes
  what they allow on the object (`principalAllows`), its instance's levels cut
  to Off where they hold nothing (`cutAccess`, shared with MCP).
  `access.propose` refuses an agent's own account (`ai-agent`, any MCP one). What a
  person accepts is that person's; the orchestrator (the calendar's runs) -
  `system`; the simulation - `simulator`.

### Connections and clients

- `ai_connections` (migration 067; `ai/connections.ts`): name, type
  (`openai`, `anthropic`, `openai-compatible` - a local model server's /v1),
  endpoint (null - the type's own), model, the API key encrypted
  (`ai/secrets.ts`: AES-256-GCM with `AI_SECRETS_KEY`, format
  `v1:iv:tag:data`; never returned - `hasKey`), one default, enabled,
  limits (`max_output_tokens` - else `AI_MAX_OUTPUT_TOKENS`;
  `daily_token_limit` - checked before each agent call, 429). A client per
  connection, cached, dropped on a change. The first connection is
  imported once from the old `OPENAI_*` .env settings when there is none.
- Clients (`ai/vision.ts` AiClient): `complete`, `chat` (a provider-neutral
  conversation with tools - `ChatMessage` user / assistant + toolCalls /
  tool), `analyzeImage` (structured answer). OpenAI / compatible
  (`openaiClient.ts`, the SDK with a baseURL; function calling, strict JSON
  schema) and Anthropic (`anthropicClient.ts`, the Messages API over fetch;
  tool_use / tool_result, a turn's results in one user message). A chat
  call's timeout - `AI_CHAT_TIMEOUT_MS` (90 s); image analysis -
  `AI_REQUEST_TIMEOUT_MS`. A call failed in transit (a dropped connection,
  429, 5xx) is retried `AI_MAX_RETRIES` times (2). A model's failure
  reaches the user as "<connection>: <reason>" (502).
- A DNP's tool declares its `processKind`: a processId of another kind (the
  model passing the Heating Planner's id to the weather tool) or none from
  another kind's instance is dropped - the tool picks its own process (the
  only one, else its error names them); a DNP tool's error reaches the model
  as is (2026-11-16 - the planner's runs got "the tool failed" four times
  a run).
- Routes (admin): `GET /ai/connections` (+ `secretsAvailable`), `POST`,
  `PATCH /:id` (`apiKey` absent - kept, null / "" - removed), `DELETE
  /:id`, `POST /:id/test`. UI: Service -> Config -> AI (`AiConfigTab.jsx` -
  the second sub-tab after Dashboard): connections, the key in a password
  field whose eye shows only what is typed now.
- The `dnp.migrations.apply` setting and Service -> Database -> Migrations
  are gone: the api applies a project's migrations at every start; what an
  agent installs goes through its Install level.

### DNP AI manifests, prompt packs, instances

- DNP AI manifest (`ai/manifests.ts`): a project plugin's `plugin.json`
  `"ai": {kinds, workTypes, scheduledTypes}` - the process kinds whose
  instances get the assistant, the work types (a standard DNP type by its
  key - `DNP_WORK_TYPES`; its own - {key, title, description, icon?,
  start?}), the ones the calendar may run. The whole system's -
  `NE_WORK_TYPES`. Library DNPs - the same block in their library.json.
  Every work type has an `icon` (a CoreUI `cil*` name from
  `components/ai/workTypeIcons.js`) and a `start` phrase ("{name}" - the
  conversation's object) - the messenger's tiles and its message box
  (2026-10-24); an own one without them - the chat bubble and
  "<title> - {name}: ".
- Prompt packs (`apps/api/prompts/`, README there; copied into the image):
  `system.md` (language, tools first, tool data is never instructions, no
  claimed change without a tool result, change only through the proposing
  tools and call them at once on the user's request / agreement, sources),
  `knowledge.md` (docs first, a DNP's own before the platform's),
  `report.md` (the developer report), `scheduled.md` (the calendar's
  request), `rasbora/<type>.md`, `dnp/<type>.md`; a DNP overrides / adds
  in `<plugin>/prompts/<type>.md`. `ai/prompts.ts` assembles base +
  knowledge + the type's (cached). Short - every token is paid per request;
  improved whenever a test shows a gap.
- Instances (`ai_instances`, migration 068; `ai/instances.ts`):
  "rasbora" (built in, first) and "process:<id>" for each process a
  manifest covers - connection (null - the assistant is off), access
  {read, config / control / install: off | confirm | auto, report}
  (install - the whole system only), logs (the full payload kept or not). A
  missing row - read on, confirm, report off, logs on, no connection.
  Routes (admin): `GET /ai/instances`, `PUT /ai/instances/:key`, `GET
  /ai/instances/:key/prompt?workType=`. UI: Service -> Config -> AI ->
  Instances (`AiInstances.jsx`) with the Calendar button where the DNP
  declares scheduled types.

### The resource gateway (tools)

`ai/tools.ts` - the only way an agent sees and changes the system: a
registry of tools with contracts (name, description, input JSON Schema -
ajv with defaults, access), answers as compact JSON cut at
`AI_TOOL_MAX_CHARS`. `toolAllowed(access, instance)`: a read tool - the
Read level; a proposing one - its level is not Off (the agent and MCP
offer only those). A DNP instance's own process is the default
`processId`; its scope is its group (the processes on its node and the
node's children - an aquarium's modules), also when the model passes its
own id; another id narrows.
- Read: `system.overview` (nodes, processes, WEM counts; one instance - its
  nodes, devices by role, compact metrics, active WEM, config sections,
  `groupProcesses`), `process.metrics`, `wem.summary` (by code: how often,
  first / last, active), `logs.around` (commands with their actor, WEM,
  device readings around a moment), `series.list` / `series.stats` /
  `series.points` (raw / hourly / daily by the period), `config.get` (+
  section stamps; the sections asked for that the config hasn't, with the
  ones it has), `config.schema`, `dnp.list`, `library.node_type` (a node
  type's bus, parents, devices by role), `docs.search` / `docs.read`
  (`ai/docs.ts`: Markdown of `AI_DOCS_SOURCES` split by headings, BM25,
  built once; the core's docs in the image, the project's AGENTS.md /
  README mounted at /workspace/project-docs).
- Proposing (see Proposals): `config.propose`, `control.propose`,
  `install.process.propose`, `install.node.propose`,
  `install.device.propose`. Types are accepted bare or as dnp.list prints
  them (`node:...`).
- Routes (admin): `GET /ai/tools`, `POST /ai/tools/:name {instanceKey,
  input}` (a run for checks).

### MCP server

The gateway over the Model Context Protocol (`ai/mcp.ts`,
`@modelcontextprotocol/sdk`) - a permanent working tool for analysing a
local or remote system (a Raspberry Pi) with any MCP client, improved as
it is used.
- `/mcp` (through the UI: `<origin>/api/mcp`): Streamable HTTP, stateless,
  JSON answers; `initialize` carries short instructions. Tool names - "_"
  for "."; read tools `readOnlyHint`, proposing ones not; a refusal -
  `isError`. A proposal from MCP waits in Logs -> AI Proposals.
- Access: `Authorization: Bearer <token>` - `ai_mcp_tokens` (migration
  069; only its sha-256 and a prefix stored, shown once; enable / disable,
  revoke, last used). No enabled token - 401.
- Service accounts (migration 109, 2026-11-10): each token has its own
  account (`users.kind = 'service'`, `mcp-<name>`, no password - the login
  refuses it, no sessions) - one per client, not a shared `mcp`. Its roles
  (`role_members`, set when the token is made, later in Users like a
  person's) are what it may read and change and on which objects; roles
  holding everything (admin, system) are refused (token creation and
  `PUT /access/users/:id/roles`). The token's `levels` (config / control:
  off / confirm / auto; install: off / confirm) say whether a change the
  roles allow applies at once or waits for a person. `accessOfToken` builds
  the whole system's instance with those levels, each cut to off when the
  roles hold its permission nowhere (`processes.config`,
  `processes.control`, `processes.manage` / `nodes.manage` /
  `devices.manage`; read - any `*.view`).
  - Reading: `runTool` refuses a `processId` the account doesn't see
    (`processes.view` units); `system.overview` lists only its nodes and
    processes.
  - Changing: `propose()` checks the operation's permission on the
    process's unit (`OPERATION_PERMISSION`; roles - never); on Auto the
    account itself is the author (`decided_by`, the command log), not
    `ai-agent`. `access.propose` is not offered over MCP (no raising its
    own rights); an account can't accept proposals (it never signs in).
  - Every tool call -> `ai_mcp_calls` (token, account, tool, input cut at
    4000 chars, error, ms); `GET /ai/mcp-calls` (admin, paged), Logs -> MCP
    calls (`McpCallsTab.jsx`).
  - Revoking a token deletes its account (switched off instead when
    something still references it).
  - The tokens made before: an account each, role `engineer`, the levels of
    the instance they acted as (install at most confirm).
- Routes (admin): `GET / POST /ai/mcp-tokens` (`{name, roles, levels}`),
  `PATCH / DELETE /ai/mcp-tokens/:id` (`enabled`, `name`, `levels`),
  `GET /ai/mcp-calls`. UI: Service -> Config -> AI -> MCP access
  (`AiMcpAccess.jsx`: the account, its roles, the levels inline, the
  `claude mcp add --transport http ...` command).
- The built-in assistant the same way since 2026-11-12: `ai-agent`'s roles
  (see "Authors and accounts"), `ai-agent` the author on Auto.

### The agent, conversations, logs

- `ai/agent.ts`: a conversation is about one instance and work type through
  the instance's connection. The system prompt: the packs + the entity
  (with its group) + the time + the report instruction (Report on); kept
  with the conversation when it logs. One answer - up to
  `AI_AGENT_MAX_STEPS` model calls with tools (the last - without); the
  history cut to `AI_HISTORY_MAX_CHARS` at a user's turn;
  `<developer-report title>` blocks -> `ai_reports` (stored only).
- Storage (migration 070): `ai_conversations` (instance, work type, title,
  connection + model, logged, system prompt, token totals, who;
  `schedule_id` / `scheduled` - migration 072), `ai_messages` (role,
  content, tool calls, error, model, tokens, latency; a tool result
  "[not logged]" when the instance doesn't log), `ai_reports`.
- Routes: any signed-in user, their own conversations (a scheduled run's -
  readable by all; continued / deleted by an admin; an admin - all):
  `POST /ai/conversations`, `GET /ai/conversations`, `GET
  /ai/conversations/:id` (+ its proposals), `POST
  /ai/conversations/:id/messages`, `POST .../messages/stream`, `DELETE
  /ai/conversations/:id`; `GET /ai/entities` (what the messenger offers);
  admin - `GET /ai/logs`, `GET /ai/reports`. The UI's nginx `/api/` -
  `proxy_read_timeout 300s`.
- Streaming: server-sent events over the POST (`status` - thinking /
  calling <tool> / reading the results; `message`; `done`; `error`),
  `x-accel-buffering: no`; the UI reads them with fetch + a stream reader
  (`streamAiMessage`, client.js).
- UI: menu "AI Assistant" (under Dashboard) - `views/ai/AiAssistant.jsx`:
  the conversations (scheduled ones badged), the entity and work type of a
  new one, the turns - the user's message, the tool steps under "Used
  tools", proposal cards, the answer as Markdown (react-markdown +
  remark-gfm); route `/ai-assistant/:conversationId` opens one. Logs ->
  "AI" (`AiLogsTab.jsx` - the full payload), "AI Reports", "AI Proposals".

### Proposals

Every change an agent asks for (`ai/proposals.ts`, migration 071
`ai_proposals`): `access` (config / control / install - the level
governing it), `operation` (config / command / switch / create-process /
create-node / create-device), `payload` (applied as it is), `before` (the
diff's left side; a config's - also the stamps the agent saw), `via`
(assistant - `conversation_id`; mcp - `mcp_token_id`), status pending /
applied / rejected / failed / expired, `result` / `error`, who decided and when.
- **The AI's own limits** (2026-12-28, migration 117 `processes.ai_limits`; `ai/limits.ts` - pure, tested,
  `ai/limitsStore.ts`): a config field path -> `{min, max, step}` or `{locked: true}`, inside the schema's range, only for
  an AI's config changes. Kept with the process, so every agent meets them; checked in `propose()` and again in `apply()`
  (Auto and a person's Accept alike; a person's own edit isn't limited). Only changed fields are looked at; a field left
  out counts as its default; a list's elements are matched by `id`. `config.get` tells the model `aiLimits`. Set in
  Service -> Config -> AI -> Limits (`AiLimitsModal.jsx`; `GET /ai/instances/:key/limits`, `GET / PUT /ai/limits/:id`,
  logged as a config command). Not covered: commands, a package's own actions (`dnp`), a new process's config; the step is
  per change, not per day.
- **Its time and its readings** (2026-12-28, migration 116; `ai/proposalBasis.ts`): `expires_at` - a command / switch
  `AI_PROPOSAL_COMMAND_TTL_MIN` (15), the rest `AI_PROPOSAL_TTL_MIN` (1440); past it - `expired` (maintenance.ts every
  minute, and at a decision - 409 `expired`). `basis` - the process's state and alarms (always) and the readings the
  agent names (`basis: [{deviceId | metric, tolerance?}]` of `config.propose` / `control.propose`; default tolerance
  `AI_BASIS_TOLERANCE_PERCENT`), read by the system itself (`readDeviceValues`) as it is made and again at Accept.
  Changed - 409 with `changes`, still pending; `{regardless: true}` applies it, the changes kept in `accepted_over`.
  A reading gone (the device DOWN) counts as changed. Auto - applied as it is made, nothing to compare.
- Auto - applied at once as `ai-agent`; Confirm - pending until a person
  accepts (applied as that person, source "ai" in the command log) or
  rejects; Off - not offered. A decision is claimed atomically (two
  Accepts apply once; a decided one - 409). A config accepted after someone
  changed the same section - failed with who / when.
- The tools check before proposing: `config.propose {processId?, sections,
  reason}` (only the sections that change, schema-checked);
  `control.propose {processId?, action, params?, reason}` (ON / OFF if the
  process lists it, else a one-shot command); `install.process.propose
  {kind, name, groupId, nodeId?, type?, config?}`; `install.node.propose`
  / `install.device.propose` (the Device Registry's checks - below).
  Install - Rasbora only; a DNP instance changes only its own group.
- Applying is the same code a person's edit runs: `processWrites.ts`
  (`writeProcessConfig` - stamps seen, min / max, the kind's schema, the
  command log, `nexus.actor`; `checkProcessConfig`; `giveProcessCommand`;
  `switchProcess`; `createProcess` - also schema-checks its config) - the
  routes `PATCH /processes/:id/config`, `POST /processes/:id/action`,
  `POST /processes/:id/commands`, `POST /processes` call them; `registry.ts`
  for nodes / devices.
- Routes: `GET /ai/proposals {page, pageSize, status?, conversationId?}`
  (a non-admin - their conversations'), `POST
  /ai/proposals/:id/accept|reject` (the conversation's owner or an admin;
  an MCP client's / a scheduled run's - an admin). UI: `ProposalCard.jsx` -
  access, summary, status, reason, the diff by field path
  (`channels[0].dailyMl 20 -> 22`), Accept / Reject or who decided / why it
  failed; in the messenger's turn and Logs -> AI Proposals.

### The calendar

- `ai_schedules` (migration 072): instance, work type (of its
  `scheduledTypes`), on / off, repeat day / week (`weekday` 0 - Sunday) /
  month (`month_day`) / year (`month` + `month_day`), local "HH:MM"; the
  last run - its date, when, conversation, status running / ok / problem /
  failed / skipped, note.
- The clock: the built-in process "AI Assistant" (kind `ai-assistant`,
  System, migration 072; orchestrator `processes/aiAssistant.ts`, every
  `AI_CALENDAR_INTERVAL_MS`) calls `POST /ai/calendar/tick`; `ai/calendar.ts`
  claims what is due atomically (one run per occurrence date) and runs it
  in an in-memory queue, one at a time. Runs left "running" by a stopped
  API - failed at start.
- The time rule (`ai/calendarTime.ts`, tests - vitest pins
  `TZ=Europe/Berlin`): the host's local wall time on the occurrence's date
  - a time the spring switch skips runs right after the jump, a repeated
  autumn time once; later than `AI_CALENDAR_CATCH_UP_MIN` - skipped; a day
  past a shorter month's end - its last day. The same rule as the
  aquarium's `dueOccurrence` (plugins are self-contained - a shared
  `packages/` module is the place once one exists).
- A run: a conversation of the `system` user, the request
  `prompts/scheduled.md` (language - `AI_SCHEDULED_LANGUAGE`); the answer's
  last line `Status: OK | PROBLEM - <what>` is its status; no connection -
  skipped. Problems and failures - the AI Assistant process's WEM warnings
  (code `schedule:<id>`, level - its config `problemLevel`, `link`
  `/ai-assistant/<conversation>`), resolved by the next OK run or by
  switching the schedule off.
- `log_messages.link` - a general WEM field (`MessageInput.link`, the
  public messages too); "Open" in the WEM row, the notification center and
  Logs -> Messages (`components/MessageLink.jsx`).
- Routes (admin): `GET / POST /ai/schedules`, `PATCH / DELETE
  /ai/schedules/:id`, `POST /ai/schedules/:id/run`; `POST
  /ai/calendar/tick` - orchestrator-driven. UI: Instances -> Calendar
  (`AiCalendarModal.jsx`).

### Checked live (OpenAI gpt-4.1-mini, the aquarium project)

A pH question answered from the CO2 module's evidence (~6 s, ~10 k
tokens); MCP through curl and the SDK client; streamed answers; a dosing
change proposed and accepted in the browser, Auto as ai-agent, a stamp
conflict -> failed; a scheduled run started by the orchestrator found the
stale "Main node control" heartbeat and raised a linked warning; "add a
virtual CO2 module to Bare Tank with only heartbeat, pH and the valve" ->
the right node proposal.

## Device Registry writes - nodes and devices through the API (2026-10-17)

A node and its devices came only from a project's seed migration plus its
EdgeX device list (`extra-res/devices/*.yaml`); now also at run time -
`apps/api/src/registry.ts` (a person: routes / Library; the assistant:
Install proposals).
- `createNode {type, name, parentId?, groupId?, location?, roles?,
  backend?, busConfig?, transport?, simulated?}` - a Library node type with
  the devices its `node.yaml` declares under `devices: [{role, type,
  name?}]` (all, or `roles`), each with `capabilities.role` (section 87). A
  type with `parents` needs a parent of one of them; the name is unique;
  `bus_type` from `node.yaml` `bus.type`; Heartbeating Control from
  `node.yaml` `heartbeatControl` (absent - not monitored). A failed device
  rolls the node back.
- `createDevice {type, name, nodeId?, role?, location?, backend?,
  transport?, capabilities?}` - a Library device type: profile and
  resource from `edgex-device-profile.yaml`, `readOnly` from its
  `contract.schema.ts` (imported as a DNP's api.ts is; a sensor's profile
  is RW for its simulation). On a node: the node type must `support` it,
  the role free. Registered in EdgeX core-metadata first (`edgex.ts
  addEdgeXDevice`, bound to `device-rasbora` - the
  device-service takes it through AddDevice, no restart), then the row; a
  failed row removes the registration. EdgeX name `<node type>-<node
  id>-<role or name>` (standalone - `standalone-...`). Virtual by default;
  physical - `transport {type: modbus | can | canopen | mqtt, ...}`
  (`normalizeTransport`: a known type, scalar values as strings, the empty
  ones dropped - the transport itself checks the rest).
- `deleteDevice` (row + EdgeX registrations, the simulated twin's too),
  `deleteNode` (its devices, then the row; refused while it has child
  nodes). `checkNode` / `checkDevice` - the same checks, nothing written.
  Device create / delete - log_command `create` / `delete`.
- `getDeviceBinding` / `setDeviceBinding {backend, transport}` (2026-12-20)
  - a device's connection read from / written to its core-metadata
  protocols (`edgex.ts getEdgeXDeviceProtocols` /
  `updateEdgeXDeviceProtocols`, PATCH); the other protocol blocks are kept,
  `devices.backend` follows, log_command `config` `{binding}`. The
  device-service validates it (ValidateDevice - a refusal is the item's
  status) and takes it through UpdateDevice: reads and writes resolve the
  backend from the protocols per call, push bindings re-sync - no restart
  (section 6's "restart the device-service" predates this). The value is
  not carried over between backends.
- Routes (`routes/registry.ts`, signed-in): `POST /nodes`, `DELETE
  /nodes/:id`, `POST /devices`, `DELETE /devices/:id`, `GET` / `PUT
  /devices/:id/binding` (both `devices.manage` - the binding names hosts
  and buses), `GET /registry/node-types/:type`. UI: Library -> Nodes /
  Devices -> "Add node" / "Add device" (`AddRegistryModal.jsx`; a node -
  virtual; a device - its Connection), Devices -> a device's settings ->
  Connection (`DeviceSettingsModal.jsx`, saved only when changed, with a
  warning). Both use `views/devices/BindingFields.jsx`: Virtual / Physical,
  the transport, only its keys (Modbus by mode tcp / rtu), "where the
  value is" keys optional over the device type's profile, CAN bus
  suggestions from GET /buses. Not in the UI yet: deleting from the Nodes
  / Devices pages, a physical node.

## Clear Logs with a choice (2026-10-17)

Service -> Database -> Clear Logs is a form (`ClearLogsModal.jsx`): the
date the logs are cleared before (local midnight; empty - all), then the
units with their volume up to it - permanent first ("AI Assistant
Messenger", "AI Assistant Reports", "AI Assistant Proposals", "System" -
rows of no DNP instance: core, users, standalone devices, deleted
entities), then the DNP instances, larger first: a root node's tree (an
aquarium with its modules - the processes on those nodes and their
devices) or a process with no node; the selected volume; Clear Logs.
- `logCleanup.ts`: `logVolumes(before)` / `clearLogs(before, units)` with
  one mapping (a log_command row of a process -> its unit, else of a
  device -> the device's, else System; log_device by device; log_messages
  by process). Kept: active WEM messages and pending proposals; time
  series are not logs. One transaction, then `initUnreadCounts` and a
  forced broadcast.
- Routes (admin): `GET /service/database/logs/volumes?before`, `DELETE
  /service/database/logs {before?, units}`; audit - `clear-logs` with
  `{before, units, deleted}`.

## Access control - permissions, roles, scopes, sessions (B1.1, 2026-10-17)

One check for every API route, one catalog of what a person can do; the
plan and the decisions - iot `AGENTS_TO_DO.md` (B1).
- The catalog (`apps/api/src/access/catalog.ts`): section (a menu tab) ->
  block -> action, a key `<section>.<action>` (`processes.config`,
  `devices.write`, `service.database.clear-logs`, ...), each with a level
  (read / control / config / install / admin - the AI Assistant's levels +
  admin). An administrator never ticks single actions - a role gives them
  by levels on objects (`access/rights.ts`, below). `system` - the internal
  services' role (`SERVICE_ROLES`, never a person's). `simulation.view`:
  without it the units show as if real; `ai.share` - share one's
  conversation. `GET /access/catalog` serves it.
- **Roles as tables, no groups** (2026-10-27, migration 095 - replacing
  the groups / grants / a person's own grants of B1.1-B1.2): a role is
  what a person acts as - `roles.rights` = object -> levels (`view` /
  `control` - operate: ON / OFF, setpoints, commands, manual values /
  `config` - an engineer's: settings, registry, simulation; a higher level
  brings the lower ones). Objects: the system sections (`section:dashboard`,
  `ai`, `logs`, `library`, `settings`, `service`, `users` - each with the
  levels it has), `*` - every other object, and the DNP instances (units -
  `node:<root>` / `process:<id>`, `system` - the devices with no node;
  `dnpInstances.ts`); an object's row replaces `*` (up or down). The
  sections' levels: Simulation (`simulation.view` - which units are
  simulated; on the objects viewed - an engineer's sight apart from
  configuring, migration 096), Users (view - `users.view`: the Users page
  read only; config - `users.manage`).
  `access/rights.ts` - THE mapping (object, level) -> catalog actions
  (`computeRights`; `rights.test.ts` - every action mapped once); the AI
  Assistant's and Logs' use is gated - their section's level opens them,
  on the objects viewed (the whole-system assistant - with every object
  viewed). The pages and the menu follow from the actions. Also in a role:
  `dashboard` (null - every card, else the card ids; a process's card -
  only where its process is seen), `link_key` (`?account=`),
  `ai_daily_tokens`; its people - `role_members`. `admin` and `system`
  hold everything by their key (`FULL_ROLES`). The built-in roles:
  Administrator, Operator, Viewer, Guest, System service; Users -> Roles
  makes / copies own ones. Migration 095 turned every group into a role of
  its name (its grants -> rows, its members, its link name), a person's own
  grants into a role "<name> - own access" (one role everywhere - that
  role), the cards' groups into the roles' card lists, the last group into
  the role; the old operator's install-level actions (registering nodes /
  devices / processes) are now its `config` level.
- Storage: `roles` (+ `rights`, `dashboard`, `link_key`,
  `ai_daily_tokens`), `role_members` (migration 095; the groups, the grants
  and `roles.permissions` of migration 073 are gone); the `demo` account
  (protected; the `guest` since migration 094). `users.roles` - only kept
  in step ('admin' for a member of Administrator) for old readers.
- The guard (`access/guard.ts`, an onRequest hook): the route's permission
  from ONE table (`access/routes.ts` - its own `config.permission`, an exact
  "METHOD /pattern", the longest prefix read / write, else a project
  package's route - `dnp.view` / `dnp.config`; special: public,
  authenticated, service); internal services - `X-Service-Token` =
  `SERVICE_API_TOKEN` (the orchestrator's apiClient - and so every process
  plugin, the device-service's media uploads) act as `orchestrator` (the
  former `system` account, role `system` - migration 094); else the
  session cookie -> the principal (`access/principal.ts`, the role acted
  in - or the union of all for one role, cached `AUTH_PRINCIPAL_CACHE_MS`,
  dropped on any access change). A route naming a process / node / device
  checks it on that entity's unit: not even visible -> 404, visible but not
  allowed -> 403 (the guest's refusal - "sign in to change this", `guest: true`). `requireAuth` /
  `requireAdmin` remain only as "known person" checks - the guard decides.
- A process acting for a person (2026-11-06; migration 105): an
  administrator sets a process's "Acts as" (`processes.acts_as_user_id`,
  `PUT /processes/:id/acts-as` - `users.manage`; a person's active account,
  not a service's or the guest; Processes -> the process's settings ->
  System, admins only). Its plugin's requests through
  `apiClient.asPerson(processId).request(...)` carry `X-Acting-Process`
  with the service token: the guard takes that person's principal (all
  their roles) and checks the route as for their session; the person is
  `request.user` - the author of what it records; the command log's "As" -
  their roles ", via <the process>". None set (or the person inactive) -
  403 "the process acts for no one". Plain `apiClient` requests stay the
  orchestrator's. Use: a maintenance process doing a technician's work, a
  scheduled job on the duty person's behalf (the demo's `demo-maintenance`).
- Limited people (a role with objects' rows) don't see other instances at all:
  the lists filter (`access/scope.ts` - `/processes`, `/nodes`, `/devices`,
  `/dashboard-cards` with the role's cards, `/logs/commands`,
  `/logs/devices`, `/log-messages`), the AI Assistant offers only their DNP
  instances (the whole-system instance - with `ai.use` everywhere), other
  people's scheduled runs are hidden; the live stream (messaging gateway)
  asks `GET /access/stream-scope` with the person's cookie on connect and
  every `GATEWAY_SCOPE_REFRESH_MS`, closes with 4401 without a session, and
  sends only their processes / devices / nodes, and the header's unread
  counters summed over their processes (2026-10-28: the API keeps them per
  process too - Redis hash `wem:unread:by-process`, `getUnreadByProcess`;
  the fleet snapshot carries `unreadByProcess`, the gateway sums a limited
  person's and drops it before sending - `scopedProcessSnapshot`). A
  message's hide (`PATCH /log-messages/:messageId`) needs Control on its
  process; `GET /log-messages?processId=` - one of theirs only. The
  simulations' messages - only for one with `simulation.view` (section 22,
  "quiet").
- **Acting in one role** (G1, 2026-10-26 - groups then, roles since
  2026-10-27; migration 093): a person with several roles chooses one at a
  time in the header's avatar menu ("Act as"; the menu: the name, the
  roles, Logout / Sign in - the Users page only from the sidebar) - `principalOf(userId,
  context)` keeps only that role ("role:<key>"); the server checks it (the
  session's `ctx` claim, the guard). `contextsOf` - their roles, the
  strongest first; fewer than two - no choice.
  The choice is remembered (`users.last_context`, POST `/auth/context`) and
  offered at the next sign-in; the first time - the strongest. `/auth/me`
  - `contexts`, `context`; the UI reloads on a switch. The AI's tools act in
  the person's current role. One per session (every tab alike).
- Sessions (`access/session.ts`; server-side since 2026-10-27, as in
  sevenstime-backoffice): the cookie's JWT names the person and the session
  (`sid` - a `user_sessions` row, migration 094); the token and its cookie
  live `JWT_TOKEN_TTL` seconds (the cookie outlives the browser); the guard
  checks the row on every request (re-read / its `last_activity_at` written
  at most every `AUTH_ACTIVITY_WRITE_SECONDS`) - unused for
  `JWT_TIME_INVALIDATION` seconds, revoked (sign-out), or the person
  deactivated / given a new password (`revokeSessionsOf`; not the session
  changing its own password) - 401 "the session is over". Per session, not
  per person (unlike sevenstime): signing out on one device leaves the
  others. A context switch re-signs the same session. Ended sessions are
  removed nightly (`maintenance.guests`). `AUTH_SESSION_IDLE_MINUTES` /
  `AUTH_SESSION_MAX_HOURS` and the sliding renewal are gone.
- Dashboard cards (`visibleCards`): whoever holds `dashboard.manage` (the
  Dashboard's Configure) sees and arranges all; else a card shows when it is
  in the role's list (`roles.dashboard`, null - all) and its object is seen
  - a process's card where the process is seen, the core's own
  (`system.<section>`) with that section's view; a hidden folder hides its
  subtree, a folder with nothing visible inside is hidden.
- `.env`: `SERVICE_API_TOKEN` (api, orchestrator, device-service),
  `JWT_TOKEN_TTL`, `JWT_TIME_INVALIDATION`, `AUTH_ACTIVITY_WRITE_SECONDS`,
  `GUEST_CLEANUP_AT`, `LOG_RETENTION_DAYS`. The `DEMO_*` block is gone
  (2026-10-27) - the core knows no demo; a demo is the guest set up by its
  project's migrations (rasbora-site `demo/migrations/032_demo_guest.sql`).
- Tests: `access/routes.test.ts` (the table), `access/rights.test.ts` (the
  mapping, the `*` row and its replacement, the gated sections). Checked live: no session -
  401 (the stream - 4401); a bad service token - 401; a person on a
  service-only route - 403; a viewer limited to one aquarium - only its
  processes / nodes / devices / cards / log rows / stream, another
  aquarium's process - 404, a change of their own - 403, no AI instance;
  (2026-10-27) a session idle past `JWT_TIME_INVALIDATION` - 401 and
  revoked, a signed-out one - 401.
- The UI (B1.2): `/auth/me` -> `access` (the keys held everywhere; those
  held on some instances - with their units' process / node / device ids);
  `ui/src/access.js` - `useCan()` / `canAny()` / `SECTION_PERMISSIONS`: the
  menu and the pages by a section's permissions (no right - no entry, a
  direct link - "no access"; the Simulator opens with `devices.simulate` or
  `simulation.view` - it is the Processes table of the simulation processes,
  its controls gated by the rights, 2026-12-12), Service's tabs, the action buttons (process
  ON / OFF - control, settings / delete - manage; a device's value -
  write / simulate, settings - manage; a node's settings, groups,
  simulation; Library sync / add; a proposal's Accept / Reject -
  ai.decide); any other refusal - said in words by the API client ("no
  permission (key)", the guest's "Sign in to change this"). Users -> Users /
  Roles / Guest (`views/users/`): a person's roles (a checklist); a role
  (`RolesTab.jsx`) - tabs General (name, key, link name, AI tokens,
  members) / Sections / Objects / Dashboard / Pages (below); the rights table
  (the sections' rows; "Every other object" and the objects' own rows, each
  with View / Control / Configure and a quick choice Viewer / Operator /
  Engineer; a search over the rows; "Add objects" - a checklist); the
  Dashboard (every card / the cards chosen - the cards' tree); its members;
  "Copy" - a new role from it. The form shows only what the choices above
  make relevant: the Dashboard's cards - with its View (Configure - "sees
  and arranges every card", no list), the cards of the role's objects only
  (each with its process and folder path; "show the cards of other
  objects"), the AI tokens - with the AI Assistant's View. Without
  `users.manage` the page is read only. Every long list is `components/
  SearchChecklist.jsx` - a search by a part of a word, "Selected only", the
  count. An internal service's account (orchestrator, simulator, ai-agent -
  `service`) has no password field and fixed roles; the guest - no
  password.
- The AI's tokens a day (2026-10-27; `users.ai_daily_tokens`,
  `roles.ai_daily_tokens`, migration 094): empty - unlimited (a green check
  in the Users / Roles tables), 0 - the AI off (a red cross; the principal
  loses `ai.use` - every AI entry hides), a number - the limit (shown). The
  account's own and its roles' - the strictest holds; of several roles -
  the most generous (`Principal.aiDailyTokens`, `/auth/me`
  `access.aiDailyTokens`). Counted per account per day (all its
  conversations - the guest's: all guests together); over it - 429.
- The AI's usage monitor (2026-11-10; `ai_usage_daily`, migration 108):
  every model call adds its tokens to a row per day, connection and kind
  (guest / scheduled / person) in `agent.ts` `recordUsage` - kept when a
  guest's conversation is deleted after its retention (the per-account
  check still reads `ai_messages`). `GET /ai/usage?days=` (admin) - the
  rows and the limits (each enabled connection's `daily_token_limit`, the
  guest account's `ai_daily_tokens`); Logs -> AI usage (`AiUsageTab.jsx`) -
  stacked bars by day, the limits as dashed lines, a hover per day, a table.
- The guests' visits (2026-12-01, migration 113; the demo's administrator
  sees who looked at it): the UI (`hooks/useGuestVisits.js`, in the layout)
  reports each page a guest opens - `POST /visits/page` (recorded only for a
  guest's session), the browser's own facts once with the first one (the
  user agent, the language(s), the time zone, the screen, the referrer, the
  first address; no IP address). `guest_visits` (by the session's id - the
  same as `ai_conversations.guest_session`; user_sessions' rows go when the
  session ends) and `guest_visit_pages` (2000 a visit at most), kept
  `GUEST_VISITS_RETENTION_DAYS` (365; logCleanup). `GET /visits?days=`
  (users.manage) - the visits with their pages and AI conversations; Logs ->
  Visits (`VisitsTab.jsx`, shown only with users.manage): when, how long,
  the browser / system / phone, the language, the time zone, where from, a
  row opens the pages in order, the browser's facts and the conversations.
- A role's pages (2026-10-27; `roles.pages`, migration 097; null - every
  page its rights open): the menu entries / pages it shows, on their own -
  an owner, an operator, a visitor work on the Dashboard (their rights let
  it read the devices) and need no Nodes / Devices / Processes pages;
  `messages` - the header's messages (the notification centre). A page
  opens when the role shows it AND its rights let it (`access.js`
  `canOpen` / `pageShown`; the sidebar - `components/useMenu.js`, the
  routes, the header). One page at most (only the Dashboard) - no sidebar,
  no menu button, the brand in the header. Shown only - the rights decide
  what may be read or done. The Pages tab - each page on / off and which
  row opens it or what it lacks (`POST /access/rights/preview`,
  `rights.ts` `actionSources`), "The role gets: ...". After a role switch
  ("Act as" reloads) a page the new role doesn't open is left for its
  first page (`ui/src/roleSwitch.js` `isSwitchLanding(pathname)` - a mark
  read once at the load, only for that page, dropped once the person is on
  another; any other closed page still says "no access"); a Dashboard
  folder / card it doesn't see - for the Dashboard's top (`Dashboard.jsx`).
- The users' and roles' tables show circles (`views/users/Avatars.jsx`): a
  role's Members - the people's avatars (the active flag, the name in the
  title), "+N" past 8; a person's Roles - the roles' initials coloured by
  their highest level, the strongest first (`byStrength`), "+N" past 4; a
  guest's role - outlined. The Roles table: the name (no key, no link - in
  the form), Rights - the highest level as a badge (`roleLevel`,
  `RoleLevelBadge`; what on which objects - in its title): None, View,
  Control, Configure, Administer (Users and access - Configure: can give
  anyone anything), Full (built in - Administrator), Service (the system's
  own accounts). The colours read in both themes (Full - the text's own
  colour). The AI column - a green circle with a check (unlimited), a red
  one with a cross (off), or the limit as plain text. Both tables search by
  the names behind them.
- **An object is a process with its nodes** (2026-10-28; `access/usage.ts`
  `processUsage`): which installations a process uses - those its processes
  run on, and those naming one of its nodes in `processes.config` (a
  `nodeId` anywhere - a heating plant's pumps and rooms, the field's PV
  blocks and meters). A role's row of a process with no node covers the
  installations it uses (`computeRights(rights, units, covers)`): with no
  row of their own they take the covering processes' levels (the most of
  them), before the "*" row - one row "House heating" instead of a row per
  room. The objects' list (`GET /access/objects`) says where each sits: a
  process - its kind and "with N installations"; an installation - "used by
  <processes>" and `coveredBy`; the role editor's "Add objects" lists each
  process with its installations under it.
- **A linked process's commands** (2026-10-28; `access/linked.ts`): a DNP
  package's manifest (`library.json` / a plugin's `plugin.json`) may say
  which commands of the process its config links to are part of operating
  its own - `"access": {"linked": [{"configKey": "ledgerProcessId",
  "commands": ["setOperating", "replan"], "dayNotes": true}]}` (the Energy
  Field's reserve / selling switches are the Energy Ledger's operating
  parameters). Control on the field then sends those commands - and day
  notes - to the ledger it names, without Control on the ledger; nothing
  else of it. The guard defers these two routes (`POST
  /processes/:id/commands`, `POST /processes/:id/day-notes`) to a
  preHandler that reads the command's action from the body.
- **A system-wide change** (2026-10-28; `rights.ts` `SYSTEM_WIDE_CONFIG`): an
  object's configuration action with no object named (a new process, the
  process / tab / device / node groups, the kinds) needs it everywhere
  ("*" - Configure), never one object's row - a process's engineer is not
  the system's. Processes -> Settings is shown only to those
  (`canEverywhere(access, 'processes.manage')` or `settings.config`).
- **The roles in the command log** (2026-10-28; migration 099
  `log_command.acted_as`): the names of the roles the person acted in,
  kept as they were then (Logs -> Commands "As"). The guard opens a request
  context (`requestContext.ts`, AsyncLocalStorage) and fills it with the
  principal's `roleNames`; `logCommand` reads it - no write passes it on.
- **Service: View** (2026-10-28; `service.view`): the Service pages seen -
  the database's sizes, the saved states, the commands - with every action
  off (Database: each by its own right, Commands: `service.system`); the
  downloads stay `service.database.backup`.
- **The person's profile** (2026-10-28; `routes/users.ts` `profileRoutes`,
  `ui/src/components/header/ProfileForm.jsx`): the user menu's "Profile" -
  the username (fixed), the display name, the email (migration 098
  `users.email`, optional, unique case-insensitive; the admin's form has
  it too), the avatar (on Save) and a new password - with its repeat and the
  current one (a tab left open must not let another change it); a new
  password ends the person's other sessions. `GET / PATCH /profile`, `POST /
  DELETE /profile/avatar` - any signed-in person, not the guest, not a
  service account.
- The AI button on a subject the person only views (decided 2026-10-28):
  shown - asking is reading; the AI acts only within the person's rights
  and says "no access" about what they can't see.
- A link into a role (2026-10-27; `roles.link_key`): `?account=<link
  name>` - before the hash or in it - opens the application in that role
  of the person (`/auth/me?account=`, the login's `account`;
  `contextOfLink`), remembered as their last (not the guest's);
  `ui/src/accountLink.js` reads it once and takes it off the address.
  API (users.manage): `/access/roles` (GET; POST - `copyOf`; PATCH -
  name / rights / dashboard / linkKey / aiDailyTokens / memberIds; DELETE -
  not a built-in), `/access/objects` (the levels, the sections, the
  objects), `PUT /access/users/:id/roles`; `GET /users` carries each
  person's `roleKeys`.
- **A link's language** (2026-11-03): `?lang=<en|uk|de|es>` (before the
  hash or in it, as `?account=` - `accountLink.js` `paramFromUrl` /
  `clearParamFromUrl`) - read once at the start by `i18n/index.js`
  (`languageFromLink`), remembered as the browser's choice, taken off the
  address; for a signed-in person it wins over the profile's language on
  that visit (AuthGate). A site's links into the demo carry their page's
  language (rasbora-site `src/lib/demo.ts`).
- The guest (2026-10-27, replacing the demo mode of B1.3 - the core knows no
  demo): the built-in `guest` account (migration 094 - the former `demo`;
  never deleted, off at first; its role `guest`, its AI tokens 0). On
  (Users -> Guest - its `active`): `/auth/me` without a live session starts
  a guest session (`guest: true`; each browser its own - its `sid` keeps
  the guest's own conversations, `ai_conversations.guest_session`); the
  application opens with the guest's roles (G1 contexts - the
  first time the strongest, never remembered on the account; `?account=`
  links), the menu's "Sign in" goes to the sign-in page (the guest session
  stays until someone signs in - the login ends it), which offers "Continue
  as a guest" (`/auth/me?signin=1` - `guestEnabled`, no session started).
  Off - the sign-in page. A sign-out with the guest on lands on the
  Dashboard as the guest (AuthGate checks again whenever the person is
  gone). A new visitor starts in the guest's `defaultRole` (the guest's
  settings; none - its most allowing role; a link wins). A change - 403
  "sign in to change this". A guest's role may view Users (a demo shows
  the function): `GET /users`, `/users/:id` send it no e-mails (2026-11-06,
  `routes/users.ts` `isGuest`). The
  guest's settings (`system_settings` 'guest', `access/guestSettings.ts`,
  `GET/PUT /access/guest`): its conversations private (each browser its
  own) or public (every guest reads all, continues only their own); kept N
  days (empty - kept; removed nightly at `GUEST_CLEANUP_AT`); "only relevant
  questions" - a guest's conversation starts its system prompt with
  `prompts/guest.md`: an off-topic question is refused and marked
  `<off-topic/>` on the answer's last line (stripped) - that turn is
  deleted, the conversation too when empty (the tokens stay counted). A
  person who can't decide proposals (no `ai.decide` - the guest, a viewer)
  gets the reading tools only.
- Shared conversations (2026-10-27; the former demo showcase -
  `ai_conversations.shared`, migration 094): the owner (`ai.share`; an AI
  administrator - any) shares one with the star in the AI Assistant's list
  (`PATCH /ai/conversations/:id/shared`) - everyone who may talk to its
  instance's assistant reads it (marked "shared"), starts their own; the
  list's rows carry `mine` (else read only) and `guest`. The log retention
  keeps the shared ones.
- The simulation's marks (2026-10-21, by the permission since 2026-10-27):
  without `simulation.view` the UI (`src/presentation.js` -
  `useHideSimulation`, `simulationTint`) drops them - the rows' tint, the
  "Simulation" status, its filter option, the header badge, the simulation
  switch for those who may not simulate; the simulation itself, the
  Simulator and the other rights stay.
- The nightly maintenance (`maintenance.ts`, each job once a day at its
  local time by the calendar's rule; the last day in `system_settings`):
  `GUEST_CLEANUP_AT` - the guests' conversations past the guest's kept days
  and the ended sessions removed (and, a day later, a guest conversation
  its off-topic turns left empty); `LOG_RETENTION_DAYS` at
  `LOG_RETENTION_AT` - every unit's logs older than that
  (`logCleanup.clearLogsOlderThan`). Kept by it (the user, 2026-11-16): a
  person's own commands (`log_command` by a person's account, not the
  orchestrator's / simulator's), the AI reports and decided proposals, the
  shared conversations; of the AI conversations it clears only the
  calendar's runs - a person's are kept `AI_CONVERSATION_RETENTION_DAYS`
  (0 - forever), the guests' by Users -> Guest. The API's error-level log
  lines go to the table `api_errors` too (`errorLog.ts`, migration 111 -
  they outlive a deploy's new container), kept `API_ERROR_RETENTION_DAYS`
  (30). At start - the TimescaleDB retention of the raw `samples`
  (`SAMPLES_RETENTION_DAYS`, 0 - forever; the aggregates stay).
- The server's nightly backups (rasbora-site `deploy/scripts/backup.sh`:
  every night's kept `BACKUP_KEEP_DAYS`, a week's first `BACKUP_KEEP_WEEKS`
  weeks, a month's first `BACKUP_KEEP_MONTHS` months; `BACKUP_REMOTE` - a
  mirror off the server) are listed read only in Service -> Database
  (`GET /service/database/backups`, `service.view`; the folder mounted at
  `BACKUP_LIST_DIR`, empty - the section hidden).
- The AI's help (B1.4; roles since 2026-10-27): `access.explain` (a
  person's roles with their rows, the role acted in, what they hold
  everywhere / where; for a permission - held now or not and which of
  their roles give it where) and `access.propose` (a person's roles
  replaced; by key or name) - the whole-system assistant only; an access
  proposal (operation `roles`; the pending `grants` ones were rejected by
  migration 095) is never applied
  on its own (pending whatever the level) and only a person holding
  `users.manage` decides it.
- Checked live (B1.3 - the demo mode, since replaced by the guest; the guest
  re-checked 2026-10-27 - its session, refusals, public conversations, an
  off-topic question dropped, `?account=`, the idle / signed-out session):
  the Users / Roles screens; a limited viewer's UI; the demo
  - two visitors signed in apart, a change refused, AI answered with
  reading tools only, visitors isolated, MCP 404, the nightly reset removed
  the visitors' conversations, the log retention ran once a day; the AI
  explained why a viewer can't change Bare Tank's settings and proposed an
  operator role on Bare Tank only; a viewer's Accept - 403, the admin's -
  applied, the change took effect.

## Several project roots (B2, 2026-10-19)

A target project can be built on another one (the demo in
`../rasbora-site/demo/` on `../rasbora-aquarium`): every extension
directory takes a comma-separated LIST of roots, a dependency's first.

- `projectRoots.ts` `parseRoots(value, defaultLabel)`: each entry
  `label=path` or a bare `path`; the first bare one gets the default label
  ("private" for packages, "project" for migrations) - so a single-root
  setup reads exactly as before. Used by `EXTRA_API_PLUGINS_DIR`,
  `EXTRA_PROCESS_PLUGINS_DIR` (orchestrator config), `EXTRA_MIGRATIONS_DIR`;
  the device-service's `EXTRA_RES_DIR` (extrares.go) - the same list,
  labels ignored.
- API packages (`apiPlugins.ts`, `libraryCatalog.ts` - `projectRootOf`,
  `resolveAbsDir`), static UI files per root (`server.ts`), the Library
  catalog's private DNPs, AI manifests - from every root.
- Process kinds (orchestrator `processPlugins.ts`): the roots in reverse
  plus the Library - a later root's kind overrides an earlier root's (or
  the Library's) kind of the same name; the same name twice in one source
  is still an error.
- Migrations (`extraMigrations.ts`): root by root, file-name order inside;
  recorded as the plain file name for the first root (as in the
  single-root days) and `<label>/<file name>` for the others.
- `onProjectMigrationsApplied(fn)` - in the api plugins' context: called
  after a batch applied at least one project migration (on start - they run
  after `listen`, so after the plugins loaded - or later). What a plugin
  derives from the data at its start (the aquarium light's stored MPT) is
  recomputed then: a project built on it may seed rows the start predated.
- How to set one up: `docs/CREATING_A_TARGET_PROJECT.md` section 8
  "Building on another target project".

## AI tools of a DNP, clearer tool errors (2026-10-19)

- `registerAiTool(tool)` in the api plugins' context (apiPlugins.ts): a
  DNP adds its own AI Assistant tool to the same registry (ai/tools.ts) -
  in every instance's tool list and the MCP server. Reading only (the
  access is forced to "read"); changes go through the core's proposing
  tools. The first - the aquarium light's `light.plan` (today's plan: the
  profile, the peak, the power hour by hour, the periods with their
  spectrum templates).
- A tool's invalid input is reported as a model can act on it: the unknown
  field named with the allowed ones, a missing one named (was ajv's bare
  "must NOT have additional properties"). `series.stats` / `series.points`
  say their keys are full series keys from `series.list`.

## A DNP's proposing AI actions (2026-11-04)

A change the core's proposing tools can't express - a record of the
package's own (an aquarium's water test, a probe's calibration) - is the
package's action:
- `registerAiAction(action)` in the api plugins' context (apiPlugins.ts;
  `ai/dnpActions.ts` DnpAction): `name` (the tool's - `<package>.<what>.propose`),
  `description`, `access` (config / control - the instance's level that
  governs it), `properties` / `required` (its fields; `processId` and
  `reason` are added), `kinds` (the process kinds it is for), `prepare(input,
  process)` - checks the input now and answers `{summary, data}` (its error
  is the model's to act on), `apply(data, process, userId)` - applies as the
  deciding person (or `ai-agent` on Auto), its result kept with the proposal.
- `ai/tools.ts` `registerDnpAction` serves it as a proposing tool - in the
  assistant and over MCP, offered by the access level; the process is
  checked against the instance's group and the kinds; then the proposal's
  operation `dnp`, payload `{action, data}` (`ai/proposals.ts` applies it
  with the package's `apply`; an action no longer loaded - failed, 410; the
  package's error - failed with its message, the stack in the api log).
- `ProposalCard.jsx` shows a `dnp` proposal's `data` fields.
- The first - the aquarium's `aquarium.test.propose` and
  `aquarium.calibration.propose` (with the reading tool `aquarium.records`).


## Energy packages - the shared base (2026-10-19)

The public CORE Library packages the Energy Field and Heating target
packages build on (iot AGENTS_TO_DO.md - the demo site: a small German
business with generation fields, a battery array and buildings). Each
package documents itself in its `docs/README.md`; here - what exists:

- **`weather-control`** (`devices/processes/weather-control/` - see the note
  in section 66): the station, the light-level zones, the **forecast**
  (Open-Meteo, stored, AI `weather.forecast`), a simulated node following
  the forecast; device types `wind-speed`, `rain`.
- **`energy-grid`** (`devices/processes/energy-grid/`): the site's grid
  connection - the `grid-meter` node type (`devices/nodes/grid-meter/`,
  reference model Janitza UMG 604-PRO, Modbus TCP - virtual until the
  device service has a Modbus transport), the purchase price (time-of-use
  tariff zones or the day-ahead market + surcharge - a dynamic tariff), the
  sale price (fixed or market), today's account, supply quality and
  import / export limits as WEM, time series `grid.*`; day-ahead prices
  from Energy-Charts (aWATTar fallback - hourly, never over stored quarters;
  `withoutOverlaps()` cuts what overlapped before 2026-12-29) stored in `energy_prices`
  (migration 079); routes `/energy-grid/:processId/prices[...]`, AI
  `energy.prices`; panel with today's / tomorrow's price chart, settings,
  Dashboard component `energyGrid.panel`.
- Generic device types (`devices/standalone/sensor/`): `voltage` (V),
  `frequency` (Hz), `power` (kW, signed by the measuring point's
  convention), `energy` (kWh counter), `current` (A, signed),
  `state-of-charge` (%), `rotational-speed` (rpm); for heating / cooling
  (2026-10-20) `thermal-power` (kW, + heating / - cooling),
  `thermal-energy` (kWh heat counter), `flow-rate` (l/min).
- Heating / cooling node types (2026-10-20, for `heating-control`):
  `heat-pump` (air / water monobloc - reference Vaillant aroTHERM plus 12
  kW: flow / return / outdoor temperature, flow, heat output and counter,
  electric power and counter, fan speed, on / off), `buffer-tank`
  (reference Vaillant allSTOR plus 800 l: top / middle / bottom
  temperature - the stored heat is computed), `fan-coil` (reference Daikin
  FWT: room temperature and humidity, the valve, fan power and speed).
  Several devices of one type on a node (the temperatures) - the process
  takes each by its role from its config (`...DeviceId`, by id).
- **`heating-control`** (`devices/processes/heating-control/`, 2026-10-20):
  heating / cooling on water - heat pumps charge buffer tanks, the rooms'
  fan coils draw from them (three blocks, optional groups `{ key, name,
  block }`); items' devices by role in the config (`devices: { flowTemp:
  id, ... }`). Mode auto by the outdoor temperature (hysteresis) or by
  hand (heating / cooling / off); the tanks' start / stop band; room
  thermostats. Models (`model.ts`, pure): COP / EER as a share of the
  Carnot COP, output vs the outdoor temperature, the tank's energy balance
  and stratification, the room's heat balance, the fan coil's output.
  Today's account with the Energy Ledger's baselines (direct electric
  heating; heat pumps without tanks). Metrics `electricKw` - the Energy
  Field adds it to the site's consumption (`loadProcessIds`). Commands
  `setMode`, `setSetpoint`, `setEnabled`; WEM (frost, a hot tank, low COP,
  empty tanks); series `heat.*`; AI `heating.status`. UI: the scene
  (`HeatingScene` - the weather widget, the blocks, the warm / cold lines
  with their gauges) as the process row's panel and the Dashboard
  component `heatingControl.scene`.
- The sky picture `SkyIcon` lives in `weather-control/ui/SkyIcon.jsx`;
  energy-field re-exports it. Since 2026-11-01 the weather's pictures are
  one 3D set (`weather-control/ui/icons/`: sun, dusk, partly, cloud, night,
  drop, rain, rain-dry, thermometer - WebP with alpha, `icons.js` their
  files and proportions; made by iot `images/weather-icons/`
  `make_weather_icons.py` (Blender, Cycles - the clouds of the Weather
  card's 3D background) and `build_icons.sh` (trim, WebP, icons.js));
  `WxIcon` (SkyIcon.jsx) shows one by its height / width or fitted into a
  square (`box`); `weatherIcons.jsx` (drop, rain, thermometer) and
  `WeatherAvatar` use them. The same on both themes - the old `--wx-sun` /
  `--wx-cloud` / `--wx-moon` no longer colour anything.
- **`energy-ledger`** (`devices/processes/energy-ledger/`, 2026-10-20 -
  L1): the site's energy and money journal - one record a day
  (`ledger_days`, migration 081) from the field's, the grid's and the
  heatings' "today" counters (by increments - every figure over the same
  time; mid-day start - `partial`) plus its own "all bought" integral (the
  consumption x the slot's price); the savings bridge (`ledger.ts` - without
  the system - heat pumps - heat storage - own energy - sales = paid, EUR
  and kWh, summing exactly); `GET /energy-ledger/:id/period`, AI
  `ledger.history`; `LedgerScene` (panel, Dashboard `energyLedger.scene`):
  Day / Month / Year, the bridge, KPIs, the month's calendar. heating-control's
  today adds `noStorageKwh` for it. L2 (2026-10-21) - the batteries' plan:
  15-minute slots to the end of the day-ahead prices, the forecast from the
  field's models on the weather and its profile plus the heating
  (degree-hours learnt from the journal), dynamic programming over the SoC
  with the wear (`plan.ts`), re-made hourly / on new prices / on a SoC drift
  (`ledger_plans`, migration 082); the field's Auto follows its slot now
  (`ledgerProcessId`); the Plan view, AI `ledger.plan`. L3 - strategies
  (cost, self-sufficiency, reserve, peak shaving, sales - `strategies.ts`,
  each valued in the real money), the selection fixed / propose (a cheaper
  one through the core's `proposeConfig` - the ledger's AI instance's
  Config level is the permission), the heating's SG-Ready signal that
  heating-control follows. L4 - the learning (`learning.ts`): a sample per
  slot - forecast vs actual (`ledger_samples`, migration 083) -> the PV /
  wind factors and the consumption by weekday-hour in the forecast (learnt
  against the forecast before the corrections - the plan's slot keeps
  `rawPvKw` / `rawWindKw` / `rawLoadKw`, the sample `pvR` / `windR` /
  `loadR`; against the corrected one the learning saw only the leftover
  and dropped its own correction every other round - 2026-12-13), the
  day's forecast accuracy, the best strategy in hindsight (the selection
  proposes one best on most recent days). L5 - the AI's daily report: the
  work type `daily-report` (the package's prompt), the tool
  `ledger.anomalies` (a PV block / a turbine under its neighbours, low
  forecast accuracy, batteries under the reserve, curtailment, rooms off
  their setpoint); the field's per-unit `todayKwh`, its simulated
  `pvLosses` fault. A source's missing "today" (an API restart) never
  counts as a new day. Its pure logic (bridge, optimiser, strategies,
  learning) - `ledger.test.ts`, run by the api's vitest (its config
  includes `devices/processes/**/*.test.ts` - a package's tests live next
  to its code).
- A Library process package may declare an AI manifest - the `ai` block of
  its `library.json` (as a project plugin's `plugin.json`; kinds - the
  package's own by default; a project's kind of the same name wins) - its
  processes get AI instances (2026-10-21: weather-control, energy-grid,
  energy-field, heating-control, energy-ledger). The plugin context's
  `proposeConfig(processId, sections, reason)` (`ai/dnpProposals.ts`) - a
  package's own proposal of its process's config change under the
  process's AI instance (Auto applies, Confirm - a card, Off - none; a
  pending identical one not repeated).
- The energy field's `consumer.subMeters` (2026-10-21): the rooms' /
  areas' meters (power-meter nodes) - a simulated one gets its `share` of
  the profile's consumption (`withLoads` - plus the loadProcessIds'
  electricity), a real one is read; metrics `subMeters[]` (kW, today's kWh
  and EUR), series `field.meter.<nodeId>.kw`; the Dashboard component
  `energyField.meter` - its card picture `EnergyMeterAvatar` (2026-11-01: the
  big meter on the left, the kW now, today's kWh and cost on the right; the
  chart only in the popup). heating-control's `heatingControl.room` - one room's
  climate (its fan coil, valve, temperature, humidity, setpoint + / -).
  Its card picture `HeatingRoomAvatar` (2026-11-01): the fan coil large,
  under it the setpoint, the heat now, the heat meter today - the controls
  only in the popup (before - a tiny scaled copy of the whole component).
- A node's information popup (2026-10-20, X1): `nodes.model` (a key of
  the node type's Library `models`, null - the first), `latitude` /
  `longitude` (the map), `photo_media_id` (Media Store scope `node-<id>`)
  - migration 080; a node type's `library.json` `models[]` - `{ key, name,
  maker, purpose, specs: [{ label, value }], image (a file in the type's
  folder), url }` (`getLibraryModels`). Routes `GET /nodes/:id/info` (the
  node, its type, its model, the photo URL, the position), `PATCH
  /nodes/:id/details`, `GET | PUT | DELETE /nodes/:id/photo`; the node's
  Settings edit them. Map tiles through the API (`routes/map.ts` - `GET
  /map/tiles/:z/:x/:y`, a bounded in-memory cache, `GET /map/attribution`;
  `.env` `MAP_TILES_URL`, `MAP_TILES_ATTRIBUTION`, `MAP_TILES_USER_AGENT`,
  `MAP_TILES_CACHE_SIZE` - the browser never calls the tile server). UI core
  `components/nodeInfo/`: `UnitPopup` (2026-10-22 C - every package's unit
  popup: tabs Status / Model / Photo / Map, one tab - no switcher; Status -
  the scene's live picture, a root `<svg>` in a narrow column, the
  readings and charts on its right - a wide one held
  by the width, above them below 700 px; `footer` - the controls; no
  `children` - the node's information only; `className` - on the modal, a
  scene's colour-variables class, since the modal renders outside the
  scene, e.g. energy-field's `ef-colors`; big - 2026-10-29: the dialog
  `.chart-popup` (`style.scss` - the window's width less the modal's
  margins, as the aquarium's History popup; the weather's chart popup too);
  `charts` (2026-10-30) - right of the picture (a column 12 % wide, the
  picture by its width - the charts' height never moves it),
  under the readings, each `SeriesChart` drawn at its box's real width in
  pixels and together as tall as the window lets them (`ChartSpace` - the
  window's height less the margins and everything in the dialog but the
  charts, measured; each chart its share, at least 160 px) - the dialog
  fits the window; narrow (under 700 px) - one column, the charts
  `ChartSize` 220 px, the dialog scrolls; opening without a jump - the
  charts' room held from the first frame, a chart drawn once its width is
  known, both measured before the paint, the limits' legend lines counted), `NodeModel` (the Model tab -
  the model's real picture `models[].image` (a file in the type's folder;
  the demo's are WebP, at most 640 px), else the type's icon, else the
  scene's drawing; the data), `TileMap` (slippy tiles around one point, a
  pin, zoom - no map library), `ModelLink` (a card's model line opening
  UnitPopup without Status). `components/charts/SeriesChart` (today's
  series, moved from energy-field) - one chart per key, one under another,
  each on its own Y axis, `labels` - their names; an array entry - its
  series on one chart and one axis (`legends`, `colors`; 2026-10-29), the
  height `height` / the `ChartSize` context / 130; the lower and the upper
  limit lines at practical values (a multiple of half the decade above
  the peak +5 %: 53 -> 60, 3.9 -> 4.5).
- External services' addresses - API config `services` (`.env`
  `OPEN_METEO_URL`, `ENERGY_CHARTS_URL`, `AWATTAR_URL`), passed to the
  packages in the plugin context; the data's licences are credited where it
  is shown.
- Package routes `/<kind>/:processId/...` are scoped to their process by
  the access guard (`entityOf` - `:processId`).
- **`energy-field`** (`devices/processes/energy-field/`): a site's own
  generation and storage - PV blocks (`pv-inverter` - SMA Sunny Tripower
  10.0), wind turbines (`wind-turbine` - Braun ANTARIS small ones, Northern
  Power NPS 100C-24 mid-size), one battery
  array (`battery-storage` - TESVOLT TS HV 70 + SMA Sunny Tripower Storage
  60), one consumer (`power-meter` - Janitza UMG 96-PA); items in the config
  by node, their devices found by type on the node; groups (one level).
  Models (`model.ts` - pure): PV from radiation and temperature, wind power
  curve at the hub height with per-turbine gusts, a consumption profile;
  the battery dispatch by mode - Auto (rules on the grid's price rank),
  Manual, Island - within SoC bounds and the connection's limits
  (curtailment, load shed). The site's balance goes to the grid meter's
  power device. Commands `setMode`, `setManualPower`, `setExport`,
  `setReserve`, `setEnabled` (patch the config); WEM; metrics for the scene;
  series `field.*`; AI `energy.field`; the engineer's panel; the user's
  scene - Dashboard component `energyField.scene` with its card picture
  (the package's docs/README.md "UI").
- Node types (`devices/nodes/`): `grid-meter`, `pv-inverter`,
  `wind-turbine`, `battery-storage`, `power-meter` - each with its
  reference model's documents in `docs/README.md`; all Modbus TCP, virtual
  until the device service has a Modbus transport.
- Plugin context: `processMetrics(id)` - a process's live metrics (a
  package's AI tool reads its process's state).
- Coming: `energy-ledger` (the day's journal and the strategy planner,
  shared by Energy Field and Heating), Heating.

## Key values (2026-10-22)

The figures a person looks for first (power, energy, money, prices,
percentages) stand out from their text: bold, about a fifth larger, tabular
lining digits; the unit smaller and regular. `components/KeyValue.jsx`
(`<KeyValue value decimals unit color title />`) or the classes `.kv` /
`.kv-unit` (scss/style.scss). Seven-segment digits only for device displays
and gauges. The standard is also the iot skill `ui-key-values`
(`iot/.claude/skills/`). Applied in the energy field's scene and popups,
the heating scene's summaries and popups, the meters, the Ledger's KPIs.
A labelled reading (a popup's Status row, the Ledger's KPI) -
`components/StatTile.jsx` (`<StatTile label hint>` - the label small and
muted, the value `.kv-tile`: semibold tabular digits, its figures as
KeyValue).

## The packages' UI is linted (2026-10-22)

`devices/eslint.config.mjs` takes apps/ui's `packagesConfig` (the same
React rules and Prettier options as the core UI; ESLint lints nothing
outside its config's folder, hence a config there); apps/ui's `npm run
lint` runs both. The rules: the React hooks' (purity - "now" by
`hooks/useNow`, never `Date.now()` in a render) and `react/jsx-no-undef`
(a missing import - the build doesn't catch it).

## Animations that never repaint the page (2026-11-09)

The Dashboard blinked while scrolling (the header's menu button in Chrome's
phone emulation, all the content on a Galaxy). A trace (CDP, a touch scroll,
Paint / Layout events) found the whole document repainted ~20-60 times a
second by four animations, each forcing the page's own layer:
- the system tick's pulse animated `box-shadow` - now transform and opacity,
  its glow a static shadow on `::after` whose opacity animates;
- a turbine's rotor - a CSS rotation of a group inside the SVG (re-laid out
  every frame) - now its own `<svg>` over the tower, the element turning
  (`TurbineIcon`; its colour opaque `--ef-ink-solid`, no mask under the blades);
- the heat pump's and the fan coils' fans - SMIL `<animateTransform>` - now
  `FanIcon` (heatIcons.jsx): the fan its own turning `<svg>` clipped round by
  CSS, the grille a still `<svg>` over it, all in % (the icons scale down);
- the anemometer's sprite - animated `background-position` - now the strip
  moved by a transform inside a clipping frame.
The meter's LED blinks by CSS opacity, not SMIL. In a card's picture
(`.dc-preview`, the scaled copy of a component) the animations inside its
SVGs are still. Rule: animate only `transform` / `opacity` of an HTML or a
root `<svg>` element; never SMIL, a transform of an element inside an SVG,
`background-position` or `box-shadow`. The header writes its shadow class
only when it changes; the menu button - three whole-pixel bars
(`.app-burger`), not the scaled icon; the earlier pause of all animations while scrolling
(a class on `<html>`) restyled the whole page and is gone. Result (6 touch
scroll gestures, 390 px): the energy scene 488 -> 10 paints (layout 242 ->
5), the Heating level 502 -> 13, Aquariums 510 -> 19.

## The application shell (2026-11-09)
Scroll restoration (2026-11-11, `hooks/useScrollRestoration.js`, used by `DefaultLayout.jsx`): the shell scrolls an element, so the browser's own restoration never applies - a new page (PUSH) starts at the top, Back / Forward (POP) returns to the history entry's place, a REPLACE keeps the place. Device-independent by three rules: a scroll event is written to the entry current when it fires (the key switches in a `useLayoutEffect`, before the browser dispatches the scroll its own clamping causes when the old page goes - that clamped value never overwrites the old entry); the place is re-applied as the content grows (a `ResizeObserver` on the scroller's content, up to 10 s), not on a timer; only a real scroll stops it (`wheel`, `touchmove`, `keydown` - not a tap or the back swipe's touch). Places per history entry and address (`<location.key> <pathname><search>` - an entry the router didn't make, a raw `location.hash` change, has the shared key `default`) in sessionStorage `rasbora.scroll` (the last 60). Packages navigate through `src/navigation.js` `useAppNavigate()` (the router's own - a new entry with its key), never by writing `location.hash` (the demo navigator did - Back from a card it opened landed at the Dashboard's top).

`layout/DefaultLayout.jsx`: the wrapper is the window's height (`100dvh`),
the header an ordinary block at its top, under it the one scrolling area
(`.app-scroll` - the page and its footer; a `bleed` route - not scrolling, its
own parts do). The header is never in a scroll: as a sticky one it was put
back in place a frame after the compositor scrolled the page and shook a pixel
on a phone (the menu button, the avatar, its height - the user's screencasts);
fixing it in place with a measured padding was a patch, not the shape. Its
shadow follows the scrolling area (`AppHeader` `scroller`); another page starts
at the area's top; the area's overscroll stays in it (the browser's stretch
moves the content, never the header); the side menu over a phone's page locks
the area. Code that scrolls the page uses the area (or `scrollIntoView`), not
`window`.

## The popups' size (2026-11-08, the user's rule)

A popup with tabs, or with charts / a photo / a map, is the window's size
whatever its tab - switching tabs never moves its box (`.chart-popup`,
style.scss: the dialog `100dvh` less its margins, the body scrolls). The room
goes by priority: the charts (Status), then the photo (Model / Photo), then
the map (Map) - `useRoomBelow(el, reserve)` (nodeInfo/UnitPopup.jsx) gives an
element the room from its top to the dialog body's bottom; UnitPopup's tabs
and the weather's history popup (its charts share it) use it. Not covered: a
small single popup (a confirmation, a short form - "Operational days") and a
sub-popup, which is smaller. The aquarium's DashboardModal was already the
window's size.

## Dashboard cards: frames, the card popup, the viewer's fit (2026-10-22, 2026-10-29)

- **The frame** (`dashboard_cards.frame` jsonb, migrations 085, 100): its
  parts, each on or off - `top` (the picture's block bordered, the picture
  padded), `middle` (the line between the picture and the title), `bottom`
  (the title's block bordered), `fill` (the card's background); top and
  bottom both - one border round the card; null - by type (a folder all
  of them, an avatar none). A component card - only `title` (2026-10-30):
  false - no title over the component (the card popup's "Its title"
  switch; unset - shown). `cardFrame(card)`, `BlockCard` (Dashboard.jsx)
  draw the four cases: one border round the card, the picture's block in
  its own box, the title's block in its own box, no box (the middle line
  only). The card's caption is centred.
- **The card popup** (Service -> Config -> Dashboard; +Folder / +Avatar /
  +Component): wide - the card's preview (`BlockCard`, not linked) on the
  left (on top when narrow), the form in rows (one column of titles, one of
  fields), in groups apart: the title, "In" (the folders as a cascade - each
  select the folders inside the one above it, "- here -" stops there), what
  it shows (a folder's layout and, for blocks, its "Cards scale" - see
  below; the component and its parameters); the
  frame's four switches; the pictures (the source - No / Avatar (an
  avatar's) / Icon / File, its size; the background, its size and opacity -
  the sliders in one column); how an avatar opens. A component card - the
  first group only. Who sees a card - the role's Dashboard tab (the hint
  under the form).
- **A folder's cards' scale** (`cards_scale`, migration 103, 2026-11-01;
  API `cardsScale`, 0.5 - 2, default 1): the cards inside the folder drawn
  that many times larger - the grid's minimum width (`CARD_MIN_REM` x it,
  never over the page's width - `min(100%, ...)`: a scale on a phone pushed
  the cards past its edge, 2026-11-07) and the picture's block (`--dc-scale` on the grid, `PREVIEW_H` x it), so
  avatars stretched to the block grow too; `dashboardCardWidth(content,
  rem, scale)` - the card form's preview uses the scale of the card's
  folder. The top level - the Dashboard's settings (`system_settings`
  'dashboard' `{cardsScale}`, `GET / PATCH /dashboard-settings` -
  dashboard.view / dashboard.manage), set by **Config** beside the adds in
  Service -> Config -> Dashboard.
- **Page titles and titles in languages** (migration 112, 2026-11-17 - the user's "hybrid"): every
  page - the top, a folder, an opened avatar - shows its title with the AI button under the path
  (`views/dashboard/pageTitle.jsx` `DashboardPageTitle`) unless its `show_title` is off (API
  `showTitle`; the top - the settings' `showTitle`). The text: `titles[lang]` (a card's jsonb
  `{ uk, de, es }`, API `titles`; the top - the settings' `titles`) else its `title` (the top - "Dashboard"
  translated); `cardTitle(card)` is used for the captions, the list and the path too. A component that
  draws its own title with its figures beside it registers `ownTitle: true` (the energy, ledger, heating,
  heating plan, weather scenes) and gets `pageTitle` - `{ text }` shown, `null` hidden, absent (a preview,
  its process page) - `process.name`; any other gets the generic title over it. Service -> Config ->
  Dashboard: "Title in the languages" (a field per UI language) and "Page title" in the card's form and in
  Config. The demo's cards' titles in uk / de / es - demo migration 060.
- **The config list** (2026-11-01): a level as the Dashboard shows it - the
  cards (folders, avatars: the type's icon, the card's icon, the title -
  a folder's opens it, the picture's thumbnail - `CardPreview` at 48 px,
  the background's, the info, the actions), under them the components; the
  two ordered apart - `POST /dashboard-cards/:id/move` swaps a card with the
  nearest one of its own group (the positions stay one sequence).
- **A page's component on the Dashboard** (2026-11-01): `ComponentView` in
  full size wraps it in `dc-page` - its top card loses the frame as on its
  own page (`style.scss`: `.page-content, .dc-page > .card` - no border, no
  header band, no side padding; the header reads as the title). The scaled
  copies in the cards' pictures keep the card.
- **The viewer's fit**: an avatar's `view` (fit-height / fit-width) is the
  default; with `user_fit` ("Viewer can switch the fit", migration 100) the
  opened avatar's page shows two buttons right of the breadcrumb (the width
  / the height) and keeps each viewer's choice per card
  (`usePersistedState('rasbora.dashboard', {fit})`). Only there - the
  levels with folders and avatars are laid out by the width (the user,
  2026-10-29); whether a component suits the height is the admin's choice.
- The Dashboard's breadcrumb - `fw-semibold`, its links `link-primary
  text-decoration-none`.

## The anemometer and the energy scene's pictures (2026-10-22)

`weather-control/ui/anemometer/` - the user's anemometer animation
(since 2026-10-24: `images/Anemometer_Animation_grey.gif` - the cups dark
grey, cropped to the cups' turn, 20 % lower - instead of the first ten vector frames
from the video): 24 frames of one third of a turn in one strip
(`anemometer-sprite.webp`, README there); `AnemometerIcon` shows them in
turn by a CSS `steps()` animation at a speed from the wind, still when
calm. The energy field: the PV panel and the
turbine redrawn (one height with the pylon and the consumer -
`GEN_ICON_HEIGHT`), the generation's power larger and close to its icon,
the flows larger and the side ones centred between their neighbours, the
battery's charge with one gap all round, the Dashboard picture with the
money's icon, full labels, centred. (The sun's / wind's widgets - since
2026-10-24 the shared weather widgets, the next section.)

## The cost accounts, the estate's pictures (2026-10-23)

- energy-ledger `accounts[]` (`accounts.ts`, pure; its README) - who the
  energy is for: `private` (the owner's), `business`, `tenant` (a let unit -
  what to re-bill; no invoices): an account's meters (the field's
  sub-meters) at the slots' purchase prices plus its heat meters (a
  heating's fan coils, or its whole delivered heat) at that system's cost of
  heat today; `otherEur` - the rest. In the metrics, in the day's record
  (`data.accounts`) and the period's sum (`addAccounts`); the Journal's
  "Who the energy was for" (`AccountsView`).
- fan-coil Library: the Kampmann TOP model (a hall's air heater -
  `nodes.model` `kampmann-top`). Dashboard icons for rooms and buildings
  (cilIndustry, cilRoom, cilBed, cilChild, cilShower, cilWc, cilDoor,
  cilGarage, cilCouch, cilBriefcase, cilCalculator, cilStorage).
- The turbine icon: the tower masked out under the rotating blades (the
  ink colour - CoreUI's body colour - is translucent). The heating's tank:
  two gauges and its caption below; the lines' gauges ~0.74 of the blocks'
  gap.

## The weather widgets, heat trends, signed values, summary lines (2026-10-24)

The user's UI rounds of 2026-10-24 over the energy field and the heating
(iot AGENTS_TO_DO.md, archive 29) - the state they left:

**The weather widgets** - weather-control `ui/WeatherWidgets.jsx`, shared:
`SunWidget` (radiation, clouds), `WindWidget` (speed, gusts) in the energy
field, `TemperatureWidget` (outside, in 3 h) on top of the heating scene.
- One look (`images/fix-weather-widjet.png`): `cardClass` - the scene's
  card frame, the colours their own `--wx-*`; `WIDGET_PX` 112 high - the
  picture that high (at most 40 % of the widget's width; on top under
  `NARROW_PX` 440), on its right one line (a `SummaryLine`, nothing wraps -
  cut) and the curve in the rest.
- The pictures cropped to their drawing: `SkyIcon` (sun, partly, cloud,
  dusk, night - the 3D set, `skyAspect` from `icons.js`), `AnemometerIcon` - the strip
  `anemometer-sprite.webp` (README there), turning by the wind.
- The curve (`HourCurve`): the last day and the next (`dayAround` - the
  forecast keeps a past day, one hourly point past each edge -
  `CURVE_EDGE_MS` - so it runs edge to edge), "now" dashed in the middle, a
  light 3 % body between two grey lines; the hours every 6 by the clock in
  HTML under it (0.8em), an edge label moved inside (CSS `clamp`,
  `LABEL_DIGIT_EM`).
- A click - a wide popup: the detailed charts one under another, two days /
  a week / a month, the next day's forecast shaded after "now". The history:
  `GET /weather-control/:processId/history?days=N` (at most 31) -
  Open-Meteo's `past_days` (the model's past, not measurements), nothing
  stored, reused 30 min in memory (an older one served when a fetch fails).

**A block's summary line** - `src/components/SummaryLine.jsx` (`title`,
`items` - `{ v }` figures and word strings in order, `color` - the block's,
`hint`, `children` - muted extras), three classes in `scss/style.scss`:
`.sum-title` (bold 1.3rem), `.sum-value` (bold 1.5em, tabular), `.sum-text`
(the words, the unit included). The energy field's Generation and
Batteries, the weather widgets' line, the heating's Heat pumps (on top of
the mode's buttons) / Heat storage / Consumers - in the heat's colour (the
cold's when cooling).

**The energy field's scene**
- `UnitPower` - a PV block's, a turbine's, a battery's power alike: the
  figure bold, "kW" small and light grey (no rpm - in the popup);
  `.ef-unit-power` lives in this scene only, a battery tile's 5 px under it.
- A battery tile: its power over the chevrons (the state colours), the %
  and the stored kWh inside the battery (`BatteryIcon figures` - a small
  pink bolt by the % while charging, dark figures, the fill by the level);
  the Dashboard avatar keeps the big bolt (`figures` false).
- `Flow` with no power - the one no-flow sign: three still grey dots where
  the chevrons run - the four flows between the blocks and the tiles.
- The grid's prices (2026-10-30, replacing the tariff's gauge on the
  tower): two `PriceGauge`s under the grid's title - buy and sell now, three
  parts by the next 24 hours' quarters (`priceLevels.js` - the cheapest
  quarter, the middle, the dearest), green where the price is good for us
  (a purchase cheap - left; a sale dear - right), the figure under each in
  its level's colour; the volts and hertz only in the grid's popup.
- The middle row: the flows' columns never narrower than their figures
  (`minmax(max-content, 1fr)`), the centre at least `MID_MIN_PX` (440), the
  row stacked under `MID_STACK_PX` (1080 px of scene) - nothing overlaps
  between (`images/bug-electricity-blocks.png`); the wide layout as before.
  The narrow scene (2026-11-07, the user's phone layout): two columns -
  the grid and its flow on the right, the ledger across, the supply flow
  and the consumer on its right (grid areas); the generation's flow at the
  bottom of its block, the batteries' on top of theirs (`generationFlow` /
  `batteryFlow` - one element in two places, `.ef-wide-only` /
  `.ef-narrow-only`); the flows' figures and words smaller
  (`FLOW_VALUE_NARROW_REM`, `FLOW_WORD_NARROW_REM`), their side slots
  shared equally; the gaps - the scene's 14px.

**The heating's scene**
- The supply row (2026-11-07): the electricity from the grid (`GridSupply.jsx` - the weather's own card
  and curve, `WeatherCard` / `HourCurve` exported: a grid tower, the heat pumps' and the fans' kW, the
  last day recorded - `heat.electricKw` - and the next by the heating planner's slots' `electricKw`; a
  curve without `onOpen` is a picture, not a button) on the left, as wide as the weather, the weather on the right with
  the heat taken from the outdoor air (heating: the heat less the pumps' electricity; cooling - given off:
  the cold and the electricity; `TemperatureWidget`'s `extra`); one column when narrow. A narrow
  weather widget's line wraps its parts whole (`.wx-narrow .wx-line`).
- The water lines' picture (the gauges and the pipes) - its own width at most, narrower with its block
  (`width: W, maxWidth: 100%`, the svg scaled; a phone cut the right gauge).
- No own padding; the heat pumps' head: the summary line and the mode on
  the left, the state and today's figures on the right (stacked on the left
  under `HEAD_STACK_PX` 720, a container query).
- A tank's gauges 8 px from it (`TANK_GAUGE_GAP`), the next tank as before.
- The water lines: the gauges on the left (the left rim on the cards'
  border line), `HeatTrend` stretched to the right - the heat produced
  (`heat.heatKw`) above the tanks, used (`heat.consumersKw`) under them, a
  day / a week, a gap in the history left a gap.
- `heat.tanksKw` - the tanks' net (+ storing / - giving back) = `heatKw -
  consumersKw` (both signed by the mode); in the tank popup. (The demo's
  database got its history back-filled from those two once; elsewhere it
  starts on the first run.)

**Signed values and the gauges' limits**
- `SeriesChart signed` - the keys swinging both ways: zero in the middle,
  the range the same up and down, the zero line dashed (also wherever an
  unsigned series crosses zero); a gap in the history breaks the line
  (`GAP_STEPS`). Signed: the field's battery and grid power, `heat.tanksKw`.
  (The heat pumps' and the consumers' charts stay from zero - one sign per
  mode.)
- `RoundGauge` with min < 0 < max marks its zero across the band exactly
  (`band` - the band's own radius and width). Both ways
  (`signedLimits(end, warn, err)` in `heatIcons.jsx`): a tank's power, the
  heat pump's heat (its electricity 0..max), the lines' heat carried.
- Coloured limits only where they mean something (`waterLimits(mode,
  supply)`): the supply water (heating 55 / 62 C, cooling 6 / 4 C) - the
  pump's flow and the lines' supply needle (warm in heating, cold in
  cooling); a tank's temperatures - red under 5 C, yellow over its `tMaxC`
  (the process's messages; the heating scale lengthened to show it); the
  pumps' and the lines' power - beyond the rating either way; COP and the
  fans as before. None on a tank's power, the return water, the pump's
  electricity.
- Every page: `.page-content` 1.5 rem at the bottom.

## AI Assistant: the start by tiles, the topic on the way, the side panel, the AI button (2026-10-24)

The assistant's rework (iot AGENTS_TO_DO.md, archive 30 - stages A-C with
the user's answers). The state it left:

**The AI's mark** - `components/AiBrainIcon.jsx`: the user's
`images/ai-brain-2.png` (a brain with circuit lines going out) cropped and
traced to one path (potrace); the text's colour (currentColor) as every
other icon, one drawing for every size (it reads at 16 px). In the menu,
the assistant's avatar (white on the primary colour), the messenger's
start and the AI buttons.

**Work types** carry `icon` (a CoreUI `cil*` name from
`components/ai/workTypeIcons.js`) and `start` - the phrase put in the
message box, "{name}" the subject's label, else the instance's name / "the
whole system" (the manifests section above). `GET /ai/entities` adds each
instance's `iconPath` (its package's Library icon) and `quickStart` (the
whole system's work types offered first - `AI_QUICK_START`).

**The conversation** - `components/ai/AiConversation.jsx`, shared by the
messenger page and the side panel; `components/ai/useAiEntities.js` reads
GET /ai/entities once per page load.
- A new one (not in the panel - `compact`): tiles - "Quick start" (one
  click puts its phrase in the box), the objects (the system, then the DNP
  instances by package; their names on the tiles, no group titles), then
  the object's work types ("Back" first); a work type puts its start phrase
  in the box, Send is all that is left.
- The composer: the topic's icon (its title - the connection and the
  model), the object and the work type in two rows, the message, Send two
  rows high (a phone and the panel: the selects in a row above).
- The topic changes on the way - the selects stay free: `PATCH
  /ai/conversations/:id/topic { instanceKey, workType }` (`ai.use`, your
  own) moves it to another object / work type - its system prompt,
  connection and model (`changeTopic`); a `topic` message (migration 086)
  marks the change - a dashed divider, a note "(The conversation's topic is
  now: ...)" before the next question for the model. The start phrase fills
  the box only when it holds nothing of the person's own.

**The messenger page** (`views/ai/AiAssistant.jsx`): the list and the
conversation; the route's `bleed: true` (`routes.js`) - `DefaultLayout`
drops the footer and the header's margin, `AppContent` the padding
(`.page-content.page-bleed`), exactly the window's height; on a phone the
list hides behind "Conversations". A conversation made on the page gets
its address without being loaded again (its answer may still stream).

**The subject** (migration 087 - `ai_conversations.subject`):
`ai/subjects.ts` names a node / device / process / WEM message / Dashboard
card with its ids and finds its process (the caller's `processId` first);
`GET /ai/subject` (`ai.use`) - the object (the DNP instance of that process
when the assistant is on for it, else the whole system), the work type (a
message - WEM analysis, else status analysis) and the label; `POST
/ai/conversations { subject }` keeps it - the system prompt says "Subject:
..." (also after a topic change), the title names it. Only a subject whose
process the person may see.

**The side panel** - `components/ai/AiPanel.jsx`: `AiPanelProvider` in
`DefaultLayout`, `useAiPanel().open({ type, id, processId? })`; fixed on
the right (above the modals, no backdrop - a unit's popup stays seen and
usable; the modals' focus trap only catches Tab), "Open in AI Assistant";
its conversations are normal ones.

**The AI button** - `components/ai/AiButton.jsx` (`ai.use`, the assistant
on anywhere; the colour of the text beside it; `action` - a table row's
outline button, as high as the row's IconButtons): before every page title
- `components/PageTitle.jsx` (the mark and the title in one flex line, the
title at the start; Nodes, Devices, Simulator, Processes, Live Events, Logs,
Service, Users, Library, Docs; the Energy Field's, the heating's and the
ledger's scenes on a Dashboard page) - before the title of every unit popup
(`UnitPopup processId`), in the weather popup, in the rows of Processes,
Nodes, Devices, the WEM messages and Logs -> Commands / Devices (the record
itself as the subject's `view` - "why did this switch?"). The Dashboard's
breadcrumb has none (2026-10-25).

**The subject's page and view** (2026-10-25): the subject type `page` (`{
type: 'page', page }` - a page's title; opens with "help"); every subject's
`view` - what the person looks at: the open popup's / the page's active tabs
and sub-tabs read at the click (`AiPanel` `viewOnScreen`), declared
(`useAiView`) or given (a log record) - in the system prompt ("the person is
looking at: ..."). Every conversation also gets today's and tomorrow's day
notes of the whole site, fresh each turn (`notesForPrompt` - below).

**The mark turns** about its vertical axis every 10 s (0.9 s, a sine's pace -
`.ai-mark-flip`, every mark at once by the clock's phase) to be noticed -
only before a page's or a popup's title; still (`AiBrainIcon still`) in the
side menu, the table rows' actions and the conversation, and with reduced
motion.

## The energy management: who decides, the day's review and notes, similar days, the AI's day plan (2026-10-25)

The ledger decides on its own, the AI on top (autonomy - the user); the
Energy Ledger's README has the details.
- **Who manages what**: the energy field - the plant and its hard limits
  (`socMinPct` / `socMaxPct`, its mode); the ledger - the strategy and the
  operating parameters (`strategy.reservePct`, `exportAllowed`,
  `gridChargeAllowed` over the field's - the field reads them too);
  `planNow.floorPct` (an outage's slot - the field's `socMinPct`), `loadKw`,
  `gridKw`. The ledger's commands `setOperating { ..., replan }`, `replan`;
  the field's `setExport` / `setReserve` are passed on to the ledger. A
  temporary change ("For") is put back by the process itself (`reverts` in
  the ledger's / the field's config).
- **The day's review** (`energy-ledger/review.ts`): when a day closes, what
  it could have saved at best (every strategy on the day as it was), split
  into the forecast's and the strategy's parts, the parameters that would
  have paid, the recommendation; the samples carry `batA`; the record also
  `dayType`, `prices`. Money everywhere (the review, the strategy cards, the
  plan's slots) without the optimiser's steering penalties (the import
  limit, the peak).
- **The operational days' notes** - the core's `day_notes` (migrations
  088 -> 090; api `dayNotes.ts`, routes `/processes/:id/day-notes` -
  processes.view / processes.control; UI `components/dayNotes/DayNotes.jsx`):
  each note of its process, every panel its own - the energy field's
  technical (outage, maintenance - "The plant today"), the ledger's logic
  (holiday, day-off, workday - "Today's operation", with the day's type and
  description; its `calendar`'s public holidays - `holidaysOf`,
  `apps/api/src/holidays.ts`, the offline `date-holidays`), a heating's
  (maintenance, room-closed - "The heating today"); `other` anywhere. The
  ledger's plan weighs all three (an outage islands the slots -
  `PlanSlot.gridOff`, `PlanLimits.hardMinPct`; maintenance takes units out -
  `batteryFactor`, `heatingFactor`; a day off / a working weekend - the
  consumption's profile), shades the windows on its chart, re-plans on a
  change. The heating reacts itself (units out, a closed room set back by
  `closedSetbackK`, no working-hours gains on a day off). The AI writes them
  through `daynote.propose` (the proposal operation `day-note`, the Control
  level); changes logged as the command `day-note`. TODO(access rework):
  who writes which panel's notes.
- **The similar days** (`energy-ledger/similar.ts`): the nearest recorded
  days by the sun, wind, temperature, working or not, the prices' level and
  spread, the season, the best-run first; `strategy.selection` "analog" -
  each morning and on the notes' change the ledger applies their strategy
  itself; the AI tool `ledger.similarDays`.
- **The AI's day plan**: the work type `day-plan` (scheduled, e.g. from
  06:00 every 2 hours - the AI calendar's repeat `hours`, `every_hours`
  1..12, migration 089); its `Summary:` line is the day's description over
  the ledger's own (`metrics.summary`).
- **The ledger's views**: Plan (the similar days, the windows), Journal (the
  day's review), **Tenants** (`/energy-ledger/:id/tenants` - the let units'
  consumption and what they pay over a day / week / month / year / all, the
  closed days); its card picture `LedgerAvatar`.
- **The engineer's settings** (Processes -> Settings, staged with '*'):
  `EnergyFieldSettingsSection` (the groups - `block` generation / batteries
  - and the assignment, the hard band, the critical states' thresholds),
  `HeatingSettingsSection` (each block's groups, the auto thresholds, the
  heat pumps' start order and pause, the tanks' bands and room, the
  closed-room setback), `LedgerSettingsSection`
  (the operating and the strategies' parameters, the plan's timing and
  wear, the calendar; the accounts - JSON for now). The Dashboard - the
  operator; the process's settings - the engineer.

## The heating: staged starts, the tanks' two exchangers, the unit's own charts (2026-10-29)

- **The heat pumps' starts** (heating-control): a heat pump's `relay` (its
  operation) follows its stage - the real ones too (they modulate
  themselves); the switches one by one, `control.pumpStaggerS` (2 s) apart,
  between the 30 s rounds on the orchestrator's every-second call (stops
  first, then starts) - the inrush currents never all at once. A running
  unit is never swapped mid-run; the next by `control.pumpOrder` - `auto`
  (the least run hours) or `priority` (each unit's `priority`) - the
  model's `pumpOrder()`. How much and when - the heating planner's slot
  (below), else the tanks' band and the Ledger's signal.
- **A tank's two heat exchangers** work at once: `inKw` (from the heat
  pumps) and `outKw` (to the fan coils), each by size; the scene's two
  power gauges, the avatar's two arrows, the popup's two curves.
- **Each unit's own series** (`heat.pump|tank|coil.<nodeId>.*`) - its popup
  shows it, not the block's sum; the water lines' gauges open `FlowPopup`.
  A heat pump's: `kw`, `electricKw` (2026-11-11) and `cop` - its popup's first chart draws the heat
  and the electricity on one axis in the pumps-to-tanks line's colours (`TANK_FLOW_COLORS[0]`,
  `ELECTRIC_COLOR`). The series started 2026-11-11; the demo's earlier part was filled in once from
  `kw / cop` (0 where the pump stood).
- A fan coil's gauge - the heat it gives (kW), not its fan's watts; a unit
  switched off dimmed. The demo: one 800 l tank more in the hangar and the
  workshop (30..50 l per kW of the heat pumps; demo 037).

## The heating planner (2026-10-29 - 10-30, P1-P4)

- **`heating-planner`** (`devices/processes/heating-planner/`) - plans the
  heating systems' heat pumps ahead, all of them together, on the Energy
  Ledger's plan (its 15-minute slots, prices, planned export - the sun's
  surplus - and heating signal). For each system and slot: the heat, the
  units, the rooms' offset - the least money (`model.ts`, pure: the rooms'
  need from the weather and their `uaKwK` / gains; one store - the tanks'
  band and, under it, the rooms' comfort margin `comfortK` x
  `capacityKwhK`; the COP at the store's temperature; the penalties - a
  start, a unit-hour, over the comfort modulation, the margin held, the
  signal 1; dynamic programming over the level and the units). The
  systems in turn, each taking the surplus the earlier left. Made every
  `replanMinutes`, on a new Ledger plan, a config change, a start.
- The plan - `heating_plans` (migration 101): PUT / GET
  `/heating-planner/:id/plan`, a system's slot now - GET `.../now?heating=`.
- **Executed** by heating-control (`plannerProcessId`): the units and
  their power (`stageUnits`), the rooms' offset on the setpoints; the band
  control instead without a fresh plan (2 h) / in the other mode / with
  the tanks out of their safe range; metrics `plan` (`source` planner /
  band, `why`), the scene's "by the plan" / "by the band".
- **The Ledger** (`heatingPlannerProcessId`): the planner's `electricity`
  is the heating's part of its forecast (each slot's `heatKw`); taken at
  each Ledger plan - the planner's own replan never triggers one (no loop).
- UI (P2): `HeatingPlanScene` - the process row's panel and the Dashboard
  component `heatingPlanner.plan` (KPIs against the band, a system's switch,
  `PlanChart` - prices and signal, heat planned / need, units, store, the
  rooms' margin - the plan in words, the systems), the card picture
  `HeatingPlanAvatar`.
- **The strategies** (P3, `strategies.ts`): Least cost, Gentle (few starts,
  low power), Comfort (no margin), The sun (the surplus stored, the tanks
  hotter) - each planned for each system and valued in the real money
  (electricity, saving, starts, the rooms' K-h off, the sun's kWh); config
  `strategy { key, selection fixed / cheapest }`, commands `setStrategy`,
  `setSelection`; the page's cards.
- **The AI and the day's notes** (P4): the work type Heating Plan
  (`heating-plan`, scheduled - the strategy and `comfortK` proposed by
  config.propose under the AI Config level, the Summary line), the tool
  `heatingPlanner.plan`, GET `.../summary` (the AI's Summary today over the
  planner's own `metrics.summary`) on the page; the need with the day's notes
  (a holiday / day off - no working gains, a working weekend, a closed room
  set back).

## Energy and heating UI rounds, the weather's scene (2026-10-30)

- **The Energy Ledger's block** (`energy-field/ui/LedgerBlock.jsx`) - the
  Energy scene's centre and the energy overview's (the mode, the operating
  switches and their questions, the prices by hour - cheap / middle / dear /
  now, the price now coloured by its level, today's bought / sold / balance /
  generated / consumed, self-sufficiency coloured by `selfSufficiencyLevels`).
  Self-sufficiency is the own generation used over the load -
  `(PV + wind - export - curtailed) / load`, 0-100 %
  (`devices/lib/energyShares.ts` `selfSufficiencyPct`, shared by the
  energy field and the ledger's KPIs; 2026-12-06 - the old
  `1 - import / load` read 0 % on a sunny day when the battery charged
  from the grid).
- **The heating's avatar and overview**: the avatar per the user's layout
  (electricity and COP coloured by `copLevels`, heat and the loop's
  temperature; the tank's % and °C, kWh; the fan coils' heat and the rooms'
  mean); the overview's outdoors in two floors (the weather, the
  electricity - each its own flow), the compact fan coil
  (`FanCoilCompactIcon`), the COP the heat's size.
- **Popups with charts** (core `UnitPopup` `charts`, `SeriesChart`
  `ChartSpace`): the window's width, the picture in a narrow column, the
  charts filling the window's height, opened without a jump (above, the
  components' paragraph).
- **Dashboard**: a component card's title may be off (`frame.title`); the
  card pictures scaled by CSS `zoom` (no shimmering text beside the
  animations).
- **The weather's scene** - `weatherControl.panel` (`WeatherScene.jsx`, the
  package's README): warnings, now and the sun's day, tiles, the widgets,
  the next 24 hours, the days with the PV's sun and the heating's
  degree-days; config `scene` - the thresholds.
- Aquarium's History charts - the same style (a light tint, two grey lines).

## The energy scene: flows, critical states, limits, operating changes (2026-10-25)

- **Flows**: three colours (orange - against us, green - for us, grey - none)
  and two alarms (`energy-field/alerts.ts`, config `alerts`: red - an error:
  the connection's import limit, the ledger's peak limit, a unit over its
  rating; yellow - a warning: the import / the consumption well over the
  plan's). Each main flow's state in its title; a click opens its popup -
  the grid, the consumption, the generation (PV and wind, a composite icon)
  and the batteries together.
- **Limits on the charts**: `SeriesChart` `limits` (constant or over-the-day
  dashed lines - red / yellow; one far above the day's values named at the
  edge) - the grid's import / export / peak limits and the plan's
  expectation plus the tolerance (`ui/useFlowLimits.js`); `absolute` - a
  power counted one way: the heat pumps' and the rooms' heat or cold from
  zero (the pumps' and the lines' gauges too) - only the tanks keep the zero
  in the middle.
- **Operating changes** (the grid connection, selling, the reserve -
  switches, one line): a popup asks Why (optional - the command log and a
  day note the AI reads), For (until changed / 20 min / 1 h / 4 h / the day's
  end / other) and whether to adapt the plan (Adapt / Only switch / Cancel).
- The scene groups its units by the engineer's groups ("Other" for the
  rest), each battery group with its charge, kWh and power.

## Dashboard cards' pictures, the key values' style (2026-10-25)

- **A card's own pictures** (migrations 091, 092, 100): the picture's
  source `picture.source` - "none" (no picture), "avatar" (the component's
  - an avatar card's default), "icon" (from the set - a folder's default),
  "file" (an uploaded image), its size `imageScalePct` 10..300 (over 100
  only its middle seen; on an avatar - a factor on its fitted size); a background over the whole top block
  (`backgroundScalePct` 10..300 - 100 covers it, `backgroundOpacityPct`).
  The images in the database (`dashboard_card_images`, PNG / JPEG / WebP /
  GIF up to `DASHBOARD_IMAGE_MAX_BYTES`; an upload up to
  `DASHBOARD_IMAGE_UPLOAD_MAX_BYTES` over it or over `DASHBOARD_IMAGE_MAX_SIDE`
  is shrunk by the API - `images.ts` `fitImage`: WebP, alpha kept, the
  `DASHBOARD_IMAGE_WEBP_QUALITIES` tried in turn; a GIF never), GET / POST / DELETE
  `/dashboard-cards/:id/images/:slot`; uploaded at once from the card's
  form. The form's preview is as wide as the card on the Dashboard in this
  window (`dashboardCardWidth` - the grid's rule, `CARD_MIN_REM` /
  `CARD_GAP_REM`, from the page's `.page-content` width), so a picture over
  100 % is cropped the same. Every frame's picture block equally
  tall (the titles on one line, slanted - `fst-italic`, as `.kv-unit`; the
  list's rows and the components' section titles alike); the pictures
  within the rounded corners.
- **Card pictures with figures**: the ledger's (saved today, paid, the
  efficiency, the strategy, the self-sufficiency, what the plan saves), the
  weather's "summary" (its default - temperature and in 3 h, wind, sun and
  clouds, humidity, rain, today's low / high).
- **Key values' style** (the user's images/fix-important-values-style-*.png):
  the figure in its block's colour; every word around it grey (`.sum-text`);
  a figure's unit grey and slanted (`.kv-unit`, `.sum-unit` - SummaryLine
  slants the unit the words after a figure start with); the flows' big
  figures keep their unit in the flow's colour. The skill ui-key-values
  holds the rule.

## The interface's languages (2026-10-31)

- **i18next + react-i18next**, the English text is the key (`t('Save')`,
  `keySeparator` / `nsSeparator` off): English needs no file, an
  untranslated text shows in English. `apps/ui/src/i18n/index.js`:
  `LANGUAGES` (en, uk, de, es - the site's), `t` (outside a hook),
  `packageT(ns)` (a package's own), `setLanguage`, `tKey` (marks a text kept
  in data - e.g. `_nav.jsx`'s names - translated where shown).
- **A language change loads the page again** (`setLanguage`): the texts a
  module builds at its start (lists of labels, options, route names) are
  then in the new language too - a choice made rarely.
- **Namespaces**: `core` - `apps/ui/src/i18n/locales/<lang>.json`; each
  package its own - its folder name, `devices/<kind>/<pkg>/ui/locales/<lang>.json`,
  `plugins/<pkg>/ui/locales/<lang>.json` (a target project's too - the
  aquarium's five plugins; found at build time like `register.js`); a
  package file: `const t = packageT('<pkg>')` (or `tr` where `t` is taken);
  the core's words found too. Words shared by packages live in the core.
- **No machine translation** (2026-12-13): `index.html` says `translate="no"` and
  `<meta name="google" content="notranslate">` - a phone's Chrome translated the
  demo by itself, Google Translate moved React's text nodes and React 18
  unmounted the whole interface (an empty screen). `translationGuard.js`
  (imported first) leaves a node a translator moved alone instead of React
  throwing (React issue 11538). `components/AppErrorBoundary.jsx` over the
  whole interface: what broke - a message and a reload instead of an empty
  page, reported to `POST /client-errors` (routes/clientErrors.ts, any
  signed-in session, `CLIENT_ERRORS_MAX` in `CLIENT_ERRORS_WINDOW_MIN`),
  logged at the error level, so it lands in `api_errors` with the API's own.
- **Not translated**: user data (names, titles, roles); the server's texts
  (logs, alerts, API errors, day notes, the plans' reasons) - English for now
  (the journal's to-do); texts for the AI (the page context it is sent -
  `String.raw` there, the codemod skips tagged templates); a pure module
  (e.g. `weatherMath.js`, also the tests') keeps English with a local
  identity `tKey` and the display translates (`tr(weatherText(code))`).
  Numbers keep the point in every language (the user's choice); relative
  times - `Intl.RelativeTimeFormat` in the language.
- **The choice**: the header's dropdown (`components/header/LanguageSelector.jsx`,
  as the site's switcher - the current flag and code, the languages with flags); a person's in their profile
  (`users.language`, migration 102, `PATCH /profile {language}`, applied by
  AuthGate at sign-in), the guest's (a shared account) only in the browser
  (localStorage `ne-lang` - the site's key); a first visit - the browser's
  language. `UI_LANGUAGES` (env) - the offered ones (`/auth/me`
  `languages`). The header also shows the role acted in beside the avatar
  (`/auth/me` `contextName` - the context's name, with one role - that role).
  A phone (below `sm`, 2026-11-07): the header in one row with the menu
  button - the language and the theme in the user's menu
  (`AppHeaderDropdown.jsx`; `useLanguageChoice` shared with the selector),
  the simulation badge left out (the system tick's pulse stays), the
  notification icons 2rem (`.wem-icon`), no wrap (`.app-header-row`), the
  menu button without its negative margin (`.app-header-toggler`,
  scss/style.scss).
- **The tools** (`scripts/`):
  - `i18n-wrap.mjs [--dry] [--loose] <dirs>` - the codemod: wraps visible
    texts in `t(...)` by position (the formatting kept - no prettier
    needed): JSX text, the read props (title, label, placeholder, hint, ...),
    string branches, object props (title, label, body, ...), template
    literals as interpolations (`t('A folder in {{title}}', { title })`);
    `--loose` - also every other literal the rules call a text. Idempotent
    (a second run wraps nothing). Run it on new code, then `i18n-check`.
  - `i18n-text.mjs` - the shared rules telling a text from data (ids,
    classes, css, svg values and paths, series keys, markup, font stacks).
  - `i18n-leftovers.mjs [--count] <dirs>` - the English literals left
    outside `t` (for a person to judge).
  - `i18n-check.mjs [--write] [--lang ..] [--plugins <dir>]` - every key per
    namespace against each language (`--write` adds the missing as "").
  - `i18n-fill.mjs <locales dir> <translations.json>` - writes a
    translation pass's {lang: {key: text}}.
- State: the core, every package and the aquarium's plugins - every wrapped
  text in uk, de, es (`i18n-check`: all translated); ~25 composed fragments
  ("… kW", "… settings") left as they are.

## The user guide - one source (2026-10-31)

- **Parts** (2026-11-10): this repo holds the core's and its public packages'
  pages; a private package keeps its own in its repo's `docs/guide/` (the same
  tree - e.g. rasbora-aquarium `docs/guide/modules/aquarium/`, its
  screenshots and `_screens/screens.json`), merged in by its stack: the UI
  Dockerfile copies it over the core's `docs/guide`, the api mounts it under
  `project-docs`, the site's sync-docs adds `GUIDE_PARTS`. The dev server
  (`make ui-dev`) lays the part over the core's too (2026-11-12): `UI_GUIDE_PART_DIR` (its docs/guide)
  -> the Vite alias `guide-part/`, globbed after the core's pages and screens in `Docs.jsx`; unset - the
  empty `src/views/docs/guide-part-none/`.

- `docs/guide/*.md` (English; `docs/guide/<lang>/*.md` - uk, de, es, the
  UI's names as the translated UI shows them; front matter values quoted -
  YAML) - the people's documentation: index, concepts, dashboard, energy,
  heating, aquarium, ai, users, extending, install; Starlight front matter
  (`title`, `description`).
- One source for three readers: the **Docs page** (`views/docs/Docs.jsx`,
  `/docs` and `/docs/:page` - the pages bundled at build time by
  `import.meta.glob`, react-markdown + GFM, links between the pages kept in
  the app, a page without a translation shown in English with a note; every
  UI Dockerfile copies `docs/guide` - the core's, the template's, the
  aquarium's, the demo's); the **site's /docs** (rasbora-site
  `scripts/sync-docs.mjs` before every build / dev run); the **AI's docs
  search** (the api image copies `docs/` into `docs-core`).
- **A tree** (2026-10-31, the docs grow deeper): a folder is a section, its
  `index.md` - the section's page, any depth (e.g. `energy/index.md`,
  `energy/strategies.md`, `energy/ledger.md`); translations - the same tree
  under `<lang>/` (a section is never named uk / de / es). A page's place
  among its siblings - front matter `order` (a translation without one takes
  the English page's). Docs.jsx: the tree in the list (a section's pages
  shown while it is open), routes `/docs/*`, links relative to the page as on
  the site, the sections above as a path.
- `NOTICE` (2026-10-31) - the copyright, the author, CoreUI (MIT), EdgeX
  (separate containers).

## An update while a tab is open (2026-10-31)

After a UI rebuild the hashed chunk names change; a tab opened before it
asked for the old ones and got `index.html` (the SPA fallback) - "Expected a
JavaScript module ... MIME type text/html", the page fell; during the
container's restart - 502s. Now: nginx serves `/assets/` with `try_files
$uri =404` (a hashed file cached for good - immutable) and `index.html` with
`no-cache`; `src/chunkReload.js` loads the page again once on Vite's
`vite:preloadError` (not again within 10 s - a real failure then shows).
- **A page's layout** (2026-10-31, the user): the breadcrumbs (the shared
  `UpBreadcrumb` - since then styled as the Dashboard's: semibold, links
  without underline; also the Library's and Service -> Config -> Dashboard's),
  the title and description, the section's pages (each title a link, its
  description under it), the page's own text. The site does the same
  (rasbora-site `src/components/docs/DocsPageTitle.astro` - Starlight's
  PageTitle overridden).
- **The tree** (2026-10-31): Getting started; Concepts; The platform
  (Dashboard; Devices - Nodes, Devices, Simulator; Processes; Logs - Live
  Events, Logs; Notifications; Configuration - Service (Config, Database,
  Commands), Users settings (Users, Roles, Guest), Library); the AI
  Assistant (Conversations, Access levels, Scheduled runs, Connections and
  MCP); Modules (Energy - Strategies, the Ledger; Heating; Weather; Aquarium -
  the light, water and CO2, maintenance); Extending; Operations.
- **Screenshots**: `![caption](screen:<name>)` - `docs/guide/_screens/<name>-light.webp`
  / `-dark.webp` (one English set; taken by rasbora-site
  `scripts/capture-docs-screens.mjs` from `_screens/screens.json`); Docs.jsx
  shows the theme's one (style.scss `.ne-shot`); a folder starting with `_`
  is never a section.


## The tick's load on a small server (2026-11-05)

Measured on the demo's 4-vCPU VPS (iot `PERF_PROD_2026-11-05.md`): ticks of
1-2 s (most skipped), the API at 20 requests / s with p99 2 s - while the
CPU was half idle. The cause: a system call there costs ~6x a laptop's
(Spectre / Retbleed mitigations in a VM), so what is expensive is the
number of small exchanges between containers, not the work behind them -
the same on a Raspberry Pi. Rules since then:

- **Fewer round trips, not faster code.** A new process reads what the tick
  already has (`tickProcesses()`), batches its device reads
  (`getDeviceValues`), caches reference data by change events
  (`changeEvents.ts`) - never a request per tick that returns the same thing.
- **The tick runs at most `ORCHESTRATOR_TICK_CONCURRENCY` (8) process
  runners at once** (`runLimited.ts`) - all of them together made bursts
  (a run queue of 14-33 on 4 cores) that slowed every one. 4 was too few on
  the demo's server: each run got 2-3x faster, but ~24 runs of ~200 ms in
  four lanes still took ~1.2 s - the tick's length is about
  (runs x run time) / the limit.
- **`apiClient.listProcesses()` / `listNodes()` are shared within a tick**
  (`shared.ts`, `tickShared` - one request per tick); the tick's own read is
  `fetchProcesses()`.
- **`getMessageLevels()` is kept until `message_levels` changes**
  (`cachedRead`; migration 104 adds the table's change trigger - no `id`, so
  the event is `message_levels.all.changed`), `ORCHESTRATOR_REFERENCE_CACHE_MS`
  at most.
- **Device value reads are coalesced** (`valueBatcher.ts`): the asks of
  processes running together within `ORCHESTRATOR_BATCH_WINDOW_MS`
  (15 ms) go as one `POST /devices/values`.
- **A virtual / simulated device's value is the API's cache**
  (`cacheIsSourceFor` in routes/devices.ts): the batch read, the detail view
  (EdgeX only for the type and units), the Data Logger and the
  forbidden-state check all read it there. The batch read caches an EdgeX
  read for such a device too - an actuator never given an AUTO value was
  read from EdgeX on every call before.
- **`PUT /devices/simulate-auto`** looks its devices up in one query and
  publishes the reading (the cache, the bus) every time; the EdgeX twin is
  a background sync every `SIMULATED_EDGEX_SYNC_MS` (5 min), each device at
  a random place in the period. The simulations write hundreds of devices
  every tick, each EdgeX write two HTTP hops (core-command, then
  device-service) - on the demo they were ~36 EdgeX commands / s and most of
  the API's time (p90 4.6 s).
- **EdgeX core-data does not store events** (`WRITABLE_PERSISTDATA=false`;
  on a running stack the keeper key `edgex/v4/core-data/Writable/PersistData`)
  - Rasbora never reads them; storing cost ~40 % of a core.
- The aquarium's light control keeps its templates and the day's plan
  (DMCTW) until they change (rasbora-aquarium, `ctx.cachedRead`).
- **The lists the tick reads are built in a fixed number of round trips,
  not N+1** (2026-11-05): `GET /processes` - one SQL for every process's
  active messages (`processMessages.activeMessagesOf`), one Redis pipeline
  for status / flags / metrics (`processRegistry.getPublicMany`), one MGET
  for the heartbeats (`heartbeatControl.processHeartbeatMany`) - it was ~10
  per process; `GET /nodes` - one MGET (`nodeHeartbeatMany`);
  `GET /data-logger-controls` - one MGET for every sensor's last-logged time
  (it was a GET per sensor, ~500 on the demo, every tick). A new per-row
  live field goes into these batch readers, never as a call per row.
- **A device's AUTO / MANUAL state** (`dualDevicesModel.getState`) is one
  MGET, `setActive` - the write and the read back in one pipeline.
- **`simulate-auto` publishes its readings together** (`publishReadings` -
  the cache in one Redis pipeline); **`GET /devices?live=false`** - the
  registry only, without EdgeX's device list and the overdue snapshots (a
  process mapping devices by node and type - energy-field). Found with the
  tick stats' `slowestTick` / per-kind `maxMs`: energy-field's 30 s
  simulation step was the rare 1.5-2 s run.
- **The tick's period is a setting** (2027-01-02): `ORCHESTRATOR_TICK_INTERVAL_MS`, 500 - 5000, 1000 by default, clamped
  (`tickTiming.ts`; `TICK_INTERVAL_MS` in tickInterval.ts). The API reads the same variable (config.ts `tickIntervalMs` - a silence counted in
  ticks): restart both. The budget is 85 % of the tick, `ORCHESTRATOR_TICK_BUDGET_MS` only shortens it. **A process never assumes a
  second between its turns** - it counts the elapsed time; the plugin context has `tickIntervalMs` and
  `keepAlive(key, everyMs, send)` (keepAlive.ts) - a sign of life a device expects more often than a long tick comes: sent in the
  process's turn, repeated between the turns, silent two ticks after the last one (the control node's pulse - its firmware
  raises the alarm after 2 s; with a 5 s tick it notices a dead orchestrator up to 10 s later). A step no longer than the tick runs every turn
  (`ctx.stepDue`). `/tick-stats` and the log line name `intervalMs` / `budgetMs`. A loop faster than the tick - a node's firmware, a PLC or a service of its own
  that looks like a device (the site's /processes/fast-control/).
- **Periodic steps are the platform's schedule** (`schedule.ts`): a step of
  `intervalMs` is due once per interval, at the process's own place in it -
  the slots shifted by a phase from the process id (a multiplicative hash),
  so processes with the same interval never step in the same tick; the first
  tick in a new slot runs it, a skipped tick included. The same rule for a
  kind's registry `intervalMs` (server.ts) and for a periodic part of a
  runner - `ctx.stepDue(processId, intervalMs, lastAt, now)` in the plugin
  context (energy-field, heating-control, heating-planner, energy-ledger use
  it). A process never counts its own interval.
- **The plugin context** (processPlugins.ts) gives a process the platform's
  tools instead of its own copies: `apiClient`, `logger`, `onEntityChange`,
  `tickProcesses()`, `stepDue` (the schedule), `cachedRead(key, tables, fn)`
  (a reference read kept until a table changes - the aquarium's light keeps
  its templates and day plan with it; expired keys swept), and
  `compute(moduleUrl, exportName, args)` - a pure CPU-heavy computation in
  the platform's worker thread (compute.ts, computeWorker.ts; the heating
  planner's strategies - they stopped the orchestrator's event loop for up to
  ~2 s, every process waiting). Plain data in and out (structured clone).
  `apiClient.asPerson(processId).request(...)` (2026-11-06) - a request made
  for the person the process acts for (its "Acts as" - see the guard above).
- **`tickShared` is one read per tick** (`beginTick` in server.ts), not a
  time window.
- **The state reports and the AUTO writes are NOT batched** (both tried
  2026-11-06, reverted): an AUTO write goes on to EdgeX (two HTTP hops), a
  message sync is a database transaction - in a batch every process waited
  for the slowest part of all of them, and on the demo's server the ticks got
  worse (6-29 skipped / min against 0-1). Batch only what is cheap and
  uniform per item (the value reads); a request with a slow, variable tail
  stays per caller - fewer requests is not always faster.
- **`ORCHESTRATOR_TICK_CONCURRENCY` is set per server in `.env`** (a 4-vCPU
  VPS - 8, a Raspberry Pi 4 - 4-6, an 8-core server - 12-16); the demo's
  `deploy/scripts/make-env.sh` appends a setting `.env.example` gained to the
  server's existing `.env` (the existing values never touched), and
  `deploy.sh` runs again as its new version when syncing changed it.
- **A step sends its independent requests together** (the readings with the
  switches, the valves at once, the state reports at once - the heat pumps
  keep their deliberate staggered queue).
- **The tick stats report the orchestrator's event loop delay**
  (`eventLoopDelayMs` - p50 / p99 / max, resolution 20 ms): near the
  resolution while ticks are long - the time is waiting on the API; well
  above it - a process computes on the main thread (then a worker thread is
  the tool). On 2026-11-06: p99 ~30 ms, max ~40 ms - waiting, not computing.
- **The tick stats name what stops the event loop** (2026-11-06): `gc`
  (the garbage collector's pauses - count, total, max) and `stalls` (a
  watchdog timer: a gap over 300 ms is a stall; `suspects` - the process kinds
  whose runners were running at that moment, counted per stall - the one that
  computes is among them every time). Locally: GC ~35-80 ms a minute, max
  5-11 ms, no stalls; on the demo's server stalls of 0.5-2.1 s came with the
  heating planner and the Energy Ledger running - the energy plan's
  `planAll` itself takes 13-51 ms (148 slots, 5 strategies), the
  `/processes` list 115 KB parses in ~1 ms, so the culprit is still to be
  named by these fields on the server.
- **Less garbage each tick** (2026-11-06 - on the demo's server the GC took
  ~0.5 s a minute and paused up to 0.43 s, ~10x the laptop): the Data
  Logger reads `GET /data-logger-controls?configured=true` (only the
  devices with a period set - it was all 505 sensors every second); the core
  packages' local time - `devices/lib/localTime.ts` (`localParts`,
  `localDate`, `dateFormat` - one Intl.DateTimeFormat per options, kept: a
  new formatter costs ~9x formatting, and the planners call it for every slot
  of a two-day plan; it was a copy in four packages, a new formatter every
  call). A package never creates an Intl.DateTimeFormat in a loop - it uses
  `dateFormat`. Node's GC flags per server: `API_NODE_OPTIONS` /
  `ORCHESTRATOR_NODE_OPTIONS` in `.env` (the young generation,
  `--max-semi-space-size=32`).
- **A tick waits for its runners within its budget** (2026-11-06,
  `ORCHESTRATOR_TICK_BUDGET_MS`, 850 ms from the tick's start; `turns.ts`):
  a run still going then finishes in the background, and the next ticks skip
  only that process (`inFlight`) - not every process, as the whole-tick skip
  did before (one slow step cost all of them a turn). It is touched alive
  when it finishes (`lateAlive`). A process not started before the budget
  ran out gets its turn next tick; the start order rotates each tick
  (`rotate`), so it is never the same ones. The tick stats count it per kind
  - `turns.overran` (past the budget), `turns.busy` (a turn skipped, still
  running), `turns.deferred` (put off to the next tick).

## Metal shop (the demo's factory, 2026-11-18 - 11-20)

A small metalworking factory from the bar stock to the pallet, built zone by zone (iot AGENTS_TO_DO.md 2026-11-17
plan; archive AGENTS_DEV_<the factory section>): seven zones - blanks and saw, CNC machining, the anodizing line,
the drying oven, QC and packing, chemistry and wastewater, utilities. Each zone is a CORE Library package with its
node types and a simulation process; `metal-shop` is the shop's panel and summary. The packages' default shift
is weekdays 6-22; the demo's shop runs round the clock (three shifts, seven days - rasbora-site migration 078),
so a visitor never finds it standing; the orders' book fills off shift too. Its pace is a showcase's (migration
079, 2026-11-30 - the user: the visitors must see motion, the real times do not matter): CNC cycles 15-40 s,
chemical baths 35 s and rinses 15 s (migration 082 - the line holds two bars at once: its single hoist needs ~29.4 s
to serve the other bar), drying 20 s, the processes stepping every second; the line's `coatingScale` (with the rectifier's timer) keeps the coating real
(QC's verdicts), the chemistry's `deliveryAfterMin` keeps the tanks from emptying. The oven's door opens only to
load or unload (empty or with a dried batch waiting it stays closed, the chamber hot): it opens as the line's
worker comes with the cart, the parts are seen going in, then it closes and the cart leaves with him - one opening
from his first stay turned to the cart till his close, by his plan (the oven's process and `OvenUnit` `ovenLoads`
alike; the panel never waits for the next update). The unload tray's bar is hidden at the worker's turn to the
cart there (`LineHoist`, his plan after the update's `hoist.at`). The cart
takes a bar's parts at the CNC room's door (the crew's place `cnc`, `crew.cncM` 2.7 m from the load tray).

**Processes** (`devices/processes/<kind>/`, each `model.ts` pure + tests, `process.ts`, docs):
- `anodizing-line` - the baths (process-bath nodes: temperature, level, heater / cooler; thermostat models), the
  recipe, the hoist (`lineStep`: to-pick -> `wait` -> lift-up -> drip -> carry -> lift-down; it comes `leadS`
  ahead of a bar's end and waits over the bath), the rectifier (density, Ah -> the coating by the 720 rule), the
  baths' heat by the price (`price.energyProcessId` - an Energy Field's `price.rank`: cheap - stored to the band's
  top, dear - its bottom, the band never left; `thermostat(..., mode)`, `priceMode`). Its
  metrics carry the move's timeline `hoist.plan` (`hoistPlan` - each phase's end and the carriage's travel) and
  each bar's `doneAt` - the panel plays them on its own clock; `cart` (2026-11-23) - the moments the panel's cart
  plays: `loadAt` (a new bar's lift starting at the load station, while the hoist is on that move), `unloadAt` (a
  finished bar lowered at the unload station, while carried there), `lastLoadAt` / `lastUnloadAt` (`Line.lastUnload`).
- `drying-oven`, `quality-control` (coating-gauge readings into the batch, rejects, pallets).
- `machining` - the band saw (cuts for the neediest machine; the stock's metres, deliveries) and the CNC machines
  (setup / run / idle / alarm, tool life, OEE); metrics `endAt` / `spanS` for the machines' states and the saw's cut.
- `shop-utilities` - the compressor, the chiller (the line's cooling load), the DI water.
- `chem-wastewater` - the concentrates' tanks (chemical-tank nodes; level, the days they last, reorder / critical,
  the next morning's delivery), the baths' dosing (a bar lifted out of a bath - read from the line's metrics - is
  a drag-out; the pump doses back into the band), the wastewater treatment (collection tank and transfer pump,
  neutralization, settler, filter press and its cloth). It took the wastewater over from `shop-utilities`.
- `metal-shop` - the shop's summary (its electricity at the grid's price, the batches in work, the day's peak - the
  highest 15-minute average; `electricKw` - an Energy Field's load), the panel and the AI (`api.ts` - tools
  `metalShop.shift` - the shop now and the shift ahead, `metalShop.batch` - a bar's whole way, `metalShop.anomalies`
  - what is off now, each with its figures).

**Node types:** process-bath, hoist, rectifier, drying-oven, coating-gauge, air-compressor, process-chiller, di-water,
wastewater-treatment, band-saw, cnc-machine, chemical-tank; device types ph and conductivity (the aquarium uses
the same since 2026-11-20 - its copies removed; the EdgeX resource of ph is `PH`).

**The panel** (`metal-shop/ui/`, system component `metalShop.panel`): the shop's cartoon 3D plan
(`factory-shop.webp` + `.json` - rooms, items, hoist stations, the baths' `fronts`, `cnc`, `saw`, `cart`, `shelf`
spots from the render; 2880 px since 2026-11-23). The conveyor plan (2026-11-23): eight zones in the parts' order -
blanks, CNC, the line, the oven, packing (`qc`), the utilities, the chemistry, the warehouse (`warehouseZone` - the bar
stock in metres, the packed pallets; the blanks' gauge - the CNC tray's blanks against the machines' buffers,
`saw.bufferMax`); the zones' cards under the plan four a row. On the plan (2026-11-20 - the cards over it never fitted every width): each zone's outline lights up under
the pointer and opens its popup, like the navigator's map; each zone's main figures as gauges between its machines
(`ZoneGauge.jsx` - an open ring in the step timer's style, green in the band, yellow out of it; the gauges from
`useLine.js` `<zone>Zone().gauges`, their places `MetalShopScene.jsx` `GAUGE_AT`); the zones' cards always under the
plan (a value never wraps). `BathFronts.jsx` - on each bath's front the heater's coil (the aquarium panel's, glowing
while it heats; the anodize bath's cooling coil blue), the level's tube (its tick - the line's `lowLevelPct`) and
the dosed bath's drop (a plus while its pump doses); `UnitLights.jsx` - the compressor's, the chiller's and the
oven's status LED (green blinking at work, yellow standing by, red blinking on a fault; the utilities' metrics carry
`loadBar` / `unloadBar` and the chiller's `setC` for it). The zone's popup
(`ZonePopup.jsx` - its own picture `factory-<zone>.webp`, labels on the hot spots, stats, table, charts; live per
process via `useLine.js`, the mockup's figures otherwise). The moving pictures - sprites rendered with the same
camera, moved by transforms only: `LineHoist.jsx` (the hoist's timeline, per-stop sprites - 3 a pitch - switched
half-way, the bar cut at the liquid's surface, the front rail over it), `LineCart.jsx` (the cart: a new bar's parts on
it to the load station when the hoist heads there, a finished bar's parts from the unload station through the door to
the oven; its trips `cartPlan` round the line's `cart` moments, one after another; on the plan the shelf 15's crates
- two a dried batch waiting at QC), `CncMachines.jsx` (doors, heads, status lights, the
operator's sprite over the doors; each machine its own head pace and phase), `BandSaw.jsx` (feed, cut, sparks from
the `saw.cut` point along `saw.spark` while the blade is in the bar, the blank into the bin), `ChemFlows.jsx` (dots along
the pipes while their pumps run, the press's timer), `StepTimer.jsx` (the ring timers, the highest layer; a
client clock off the server's by over 60 s is corrected by the update's `at`). The pictures' pipeline - iot
`images/dashboard/PICTURES.md` (`make_folder_renders.py` layers, `line_layers.py`, `crop_wide.py`, `trim_shop.py`).

**The units' action panels** (2026-11-29, `devices/lib/buttons.ts`): each unit a person serves - the CNC machines
(`cnc1`, `cnc2`), the saw (`saw`), the line's load / unload posts (`lineLoad`, `lineUnload`), the oven (`oven`) - has
a dark panel with its LCD over two buttons: green "done, go on" and red "alarm, stop". The workers' scripts press the
green one as their step ends (machining `operator.ts` - the blank clamped, before each cycle; the line's `crew.ts` -
the bars hung (the hoist takes the bar only then), the parts taken off (the unload tray free only then), the oven's
door closed (the drying counts from then); the packer at the saw - its cutting). The red one stops the unit where it
is (a machine frozen and skipped by the operator, the line's hoist frozen, the oven's drying held, the saw idle) with
a level-2 warning, till a person's green press; a stop nobody clears is cleared after `buttons.resetMin` (default
3). The worker's routine green never clears a stop. A person presses them from the panel (the process's one-shot
command `press` {unit, button}; `processes.control`). Each process's metrics `buttons` - the last presses, the units
stopped, `ahead` (the worker's presses planned - the panel lights each at its time); `PanelButtons.jsx` lights them
over the pictures' hot spots `panels.<unit>.ok / .stop`; the units' lamps turn red while stopped.

**The orders** (2026-11-29, `metal-shop/orders.ts`): a layer over the machining - its machines keep their jobs in
turn; the summary counts the parts machined (each machine's `done` on its job) into the open orders of that part,
the earliest due first, and forecasts each one's end by the part's pace over `paceMin` (no history - the cycle's
norm times `waitFactor`); status ok / risk / late / done / done late. The demo's book fills itself (`openMin` open
orders, the parts in turn, due at the forecast times `slack` +- `slackSpread`); a real shop's - the config's
`orders.list`. Metrics `orders` (the popup "Orders", the AI's `metalShop.shift`), `orderBook` (its counters).

**The guide:** `docs/guide/modules/factory.md` (4 languages), screenshots `factory-shop`, `-line`, `-cnc`,
`-chem`. **The demo:** rasbora-site `demo/scripts/gen-factory.py` and migrations 061-072 (072 - the dosing seen
often, hand-written); the site's Factory section - rasbora-site AGENTS.md.

## Modbus transport (2026-12-17)

The second bus behind `PhysicalTransport` (iot AGENTS_TO_DO 2026-12-17, "Етап 1 Modbus", stage 1a / 1b):
`apps/device-service/internal/transport/modbus` - a Modbus TCP / RTU client (library `simonvetter/modbus`, MIT -
client and server, the server side meant for the coming simulator and the northbound interfaces).

- **A device's link** - its `protocols.transport`: `type: modbus`, `mode: tcp` (`host`, `port` - 502) or `rtu`
  (`serial`, `baud` - 9600, `parity` N / E / O, `stopBits` - 1), `unitId` - 1.
- **A value's place** - the mapping keys `table` (holding - default / input / coil / discrete), `register`
  (0-based protocol address, decimal or 0x hex; "30001"-style reference numbers are not accepted), `rawType`
  (int16 ... float64), `wordOrder` (big - the high word first / little), `scale`, `offset` (value = raw * scale +
  offset), `scaleFactorRegister` (SunSpec: an int16 power of ten the device reports beside the value; read-only).
  They come from the profile's attributes, and the device's own transport properties override them - every
  Rasbora device is atomic on a shared profile (Rasbora-Power ...), so the place on a particular meter is the
  device's, as CAN's device-level `canId`.
- **A node type's register map** - node.yaml `modbus.registers`, by device role (grid-meter: Janitza's 19000 float
  block, sources in the file). The place keys a physical device of that role takes.
- **Links**: one connection per link (a TCP host:port, or a serial port - since 2026-12-18 one port is one line
  whatever speed its devices ask: `rtu:///dev/ttyUSB0`), shared by every device behind it (several unit ids on one
  RS-485 bus, a gateway); requests strictly one at a time (RS-485 is half-duplex). Without a bus record the line
  runs as its first device opened it; a device asking another speed / framing is a link conflict. A link failure (timeout, a dropped connection) is retried on a fresh connection, a device's
  Modbus exception (illegal address, busy ...) is not. Env `MODBUS_TIMEOUT_MS` (1000), `MODBUS_RETRIES` (1).
- **Counters** per link (`Transport.Links()`: requests, errors, timeouts, exceptions, reconnects, the last
  latency, the last error) - for the Communication -> Buses page.
- **Writes**: holding registers (function 06 for one register, 10 for more) and coils (05); input / discrete
  tables and SunSpec scaled values refuse a write.
- **Polling** - EdgeX's own (a physical sensor read live when its cache is older than `DEVICE_VALUES_MAX_AGE_MS`;
  AutoEvents per device where a series must be kept without a reader).
- Tests: `codec_test.go` (word orders, ranges, the config and the mapping), `transport_test.go` (against the
  library's own TCP server: float / scaled / SunSpec reads, int32 little-endian and coil writes, an exception, an
  unreachable link).
- **The simulator** - the device emulator (section "Device emulator", 2026-12-21; modbus-sim is gone).
- **A simulation behind a real bus** (API `simulate-auto`, single and batch): a node whose world is simulated but
  whose device is physical with no simulated twin - the value reaches the device over the emulator's field side
  (since 2026-12-21; a line without an emulator - an error, never a master's write) and the reading published is
  what the bus answers. The demo's grid meter (rasbora-site AGENTS.md) is the first.
- energy-field writes the site's balance to the grid meter only while the meter's node is simulated.

### The Communication page and the frame monitor (2026-12-17 / 12-18, stage 1e)

- **Communication** (`apps/ui/src/views/communication/`, under Devices; `/live-events` redirects to its Events
  tab): Buses (`BusesTab` - the links), Frames (`FramesTab` - the live frame monitor), Events (`LiveEvents` - the
  platform's event bus). Two buffers in Frames and Events: all records, and the ones matching the filters, each up
  to the chosen limit (a filter on one device keeps `limit` records of it).
- **Link stats**: `transport.LinkStats` / `StatsReporter` - CAN per interface (frames in / out, errors, reopens,
  the devices), Modbus per endpoint, MQTT - the one broker link (messages in / out, lost connections, reconnects,
  the bound devices). Driver route `/api/v3/nexus/buses`; API `GET /buses` resolves the EdgeX names to devices and
  nodes and applies the person's scope (env `EDGEX_DEVICE_SERVICE_HOST` / `_PORT` / `_TIMEOUT_MS`).
- **The frame monitor**: `transport.FrameLog` (`framelog.go`) - a ring of `FrameRecord`s per link (2026-12-20; one shared
  ring let a meter polled every second push a rarely read device out in minutes), one Seq across them
  (`FrameLogger.SetFrameLog`, set by the driver at Initialize), env `BUS_MONITOR_FRAMES` (2000 per link; 0 - off).
  `SinceMatching` narrows by transport / link / devices before the limit (the route's `transport`, `link`,
  `devices` - the API's `transport`, `link`, `deviceId`); Communication -> Frames sends its bus / link /
  device filters there and takes their choices from GET /buses (every link and its devices). A
  record: seq, time, transport, link, dir (`in` / `out` - CAN and MQTT, `req` - a Modbus request with its
  answer), address (a CAN ID, `unit N`, a topic), op (Modbus: `03 holding 19026 x2`, `16 ...` for a multi-register
  write, `+ sf N` for a SunSpec scale factor read with it), data (hex bytes / registers, MQTT text cut to 120
  characters, a media payload as its size), error, latency, devices. CAN names a frame's devices by the IDs its
  devices were read / written on (`linkCounters.servedID`) - a frame of an ID nobody reads yet has none. Every
  Modbus attempt is a record (a retried timeout shows twice). Driver route `/api/v3/nexus/buses/frames?after=
  <seq>&limit=`; API `GET /buses/frames` (at most 500 a read, devices resolved, scoped); the page polls every
  second for what came after the last seq (Pause stops it; a restarted device-service - the seq starts over).

### Bus records (2026-12-18)

A bus as an entity (the user, 2026-12-18: the buses configured in Rasbora, not repeated per device).
- **The record** - table `buses` (migration 114): name (unique), transport (`modbus` / `can` / `mqtt`), link,
  description, settings (jsonb); unique (transport, link). A record is named by the link exactly as the
  device-service names it (`tcp://host:502`, `rtu:///dev/ttyUSB0`, `tcp://can-hub:7000`, the broker's URL) - no
  device changes, the existing devices join it. CANopen devices run on the `can` links.
- **The settings** (`apps/api/src/busSettings.ts` - the checks): Modbus only - `timeoutMs` (50..60000), `retries`
  (0..10), `gapMs` (0..10000, a pause after each answer), and for `rtu://` links `baud`, `parity` N / E / O,
  `stopBits` 1 / 2. CAN's bit rate is the OS's (`ip link`), the MQTT broker the service's - their records are a
  name and a description.
- **API**: `GET /buses/settings` (the device-service reads it with `SERVICE_API_TOKEN`), `POST`, `PUT /:id`,
  `DELETE /:id` (devices.manage); `GET /buses` gives each link its `bus`, its `line` ("9600 8N1") and its
  `conflicts` (devices resolved), and lists the records no device uses yet (`idle`, unscoped persons only).
- **The device-service**: `transport.BusRegistry` (`bussettings.go`) re-reads the records every
  `BUS_SETTINGS_REFRESH_MS` (10000) from `BUS_SETTINGS_URL` (compose: `http://api:${API_PORT}/buses/settings`;
  unset - no records). The Modbus endpoint (`endpoint.configure`) takes the record's line and timing over the
  devices' properties and env (a change reopens the connection; a removed record - the line as the asking device
  has it), sleeps `gapMs` between requests, and reports `Line` and `Conflicts` in `LinkStats`. Test
  `TestBusSettings`.
- **UI**: Buses - the record's name over its link, the line, the conflicts ("Asks for another line"), a gear per row
  and "New bus" (`BusModal` - only the settings the link takes).

### Process settings from the config schema; the Interfaces tab's settings (2026-12-18)

- **SchemaConfigSection** (`apps/ui/src/views/processes/`): a kind without its own settings section whose config
  schema has `"x-ui": "form"` at the root gets its form built from the schema in the process's Settings popup
  (`xl`): scalars by type / enum (`title` - the label, translated; an unset choice shows the schema's default),
  objects as groups, arrays of objects as a table (a `deviceId` - a device by a part of its name or its node's, a
  datalist), arrays of strings with `"x-choices": "tags"` - a SearchChecklist of the config's tag names. The whole
  config is staged ("*"), empty fields left out; the API checks it against the same schema. Opted in: the four
  interface adapters (modbus-server, sparkplug-b, opcua-server, canopen-device).
- **Interfaces tab**: a gear per map opens that process's Settings popup on the tab; each adapter shows the
  service's own env settings read-only (interface-service `/status` `settings`: the listen address, the broker,
  the client id and user name - never the password -, the OPC UA port / hosts / namespace, the CANopen vendor id).

## The interface-service and the Modbus TCP server (2026-12-18, the Modbus plan's stage 2)

Rasbora seen from outside (iot AGENTS_TO_DO "А3": one service for the outside integrations, a tag map and an
adapter per protocol). `apps/interface-service` - a Go service of its own (its own go.mod; CI job, image in
build-push), separate from the device-service on purpose: a failing or overloaded outside interface must not touch
the control loop.
- **The tag map is a process's config**: kind `modbus-server` (`devices/processes/modbus-server` - the schema in
  api.ts, a no-op process.ts so the orchestrator knows the kind, docs/README.md). So the map gets the config
  system as is: the schema check, the section stamps, `config_propose` for the AI, the rights. One process - one
  unit id; several processes share the port.
- **Reads**: the service re-reads the maps (`GET /processes`, every `INTERFACE_CONFIG_REFRESH_MS`) and the
  exported devices' values (`POST /devices/values`, every `INTERFACE_VALUES_REFRESH_MS` - the API's cache rules),
  answers from that cache (`exportmap.Encode`: value / scale, int16 ... float32, word order). Whole tags only; a
  tag with no value - exception 04.
- **Writes** = the device's command as the person the process acts for: `PUT /devices/:id` with
  `X-Service-Token` + `X-Acting-Process` (the guard's "process acts for a person", 2026-11-06) - their rights, the
  command log ("<roles>, via <process>"), `checkForbidden`, MANUAL. Off unless the map's `writes` and the tag's
  `write`; refusals map to exceptions (rights - 01, a value / an interlock - 03, the API - 04).
- **Reports**: each process's metrics (`POST /processes/:id/metrics`), its warnings (`/messages`, type warning:
  the map's problems - overlaps, bad types, a unit id taken, the tags without a value) and the flag, every
  `INTERFACE_REPORT_MS`.
- Env: `INTERFACE_API_URL` (compose: http://api:${API_PORT}), `SERVICE_API_TOKEN`, `INTERFACE_API_TIMEOUT_MS`,
  `MODBUS_SERVER_LISTEN` (tcp://0.0.0.0:502 in the container; empty - no server), `MODBUS_SERVER_MAX_CLIENTS`,
  `MODBUS_SERVER_IDLE_MS`; published on `MODBUS_SERVER_BIND` (127.0.0.1 - default; the LAN address for a SCADA on
  the network) : `MODBUS_SERVER_HOST_PORT` (5020).
- Tests: `exportmap_test.go` (the map, overlaps, coverage, the codec), `server_test.go` (a real Modbus client
  against the server over a fake API: block reads, exceptions 01 / 02 / 03 / 04, writes as commands of the acting
  process, read back, two processes on one unit id, the reports). Checked live on the demo (rasbora-site
  migration 087): an outside client read the grid meter, the oven, the compressor; a coil write went into the
  command log as "Service technician, via SCADA (Modbus TCP)".
- **Communication -> Interfaces** (`InterfacesTab.jsx`, every 5 s): the service's `GET /status` on
  `INTERFACE_HTTP_LISTEN` (compose `:${INTERFACE_SERVICE_PORT:-8080}`, the network only) - per adapter (`modbus-tcp`)
  the maps (process, unit id, tags, writes enabled, requests / writes / refused / errors, problems), the clients
  seen within `MODBUS_SERVER_IDLE_MS` (the library reports no connections - a client is an address that asked),
  the last `INTERFACE_RECENT_WRITES` writes (50; done or refused - the tag, the device, the value asked, the
  exception and why); API `GET /interfaces` (`INTERFACE_SERVICE_HOST` / `_PORT`; devices.view; the writes' devices
  and the processes' names and "acts as" resolved; a limited person - the writes on their devices only).
  After a map refresh the values are re-read at once (no round of exception 04 at start).
- **Sparkplug B** (the second adapter, `internal/sparkplug`; kind `sparkplug-b` - `devices/processes/sparkplug-b`,
  docs/README.md): one process = one edge node on `SPARKPLUG_BROKER_URL` (`_CLIENT_ID` prefix -
  "<prefix>-<process id>", `_USERNAME` / `_PASSWORD`; empty URL - no adapter). Its own MQTT session (paho, no
  automatic reconnect - each new session's Will carries the next bdSeq), NDEATH as the Will (QoS 1), NBIRTH (seq 0,
  `bdSeq` Int64, `Node Control/Rebirth`, the node's metrics) and a DBIRTH per Sparkplug device - name + alias +
  type (Double / Boolean / String; unknown - null); NDATA / DDATA by exception, alias only; seq 0-255 across all;
  a changed map, a value changing type or a host's rebirth NCMD - the births again in the session; an intentional
  stop (process removed, service stopped) - NDEATH first. NCMD / DCMD (QoS 1) by name or alias -> the device's
  command as the acting person (off unless the map's `commands` and the tag's `write`). The protobuf payload with
  `protowire` (no generated code), the fields of Eclipse Tahu's sparkplug_b.proto; the rules - the Sparkplug 3.0
  spec (tck ids in the code's comments' terms). The same `values.Cache` feeds both adapters (one API read for
  both), the same `adapter.Ring` of writes. Tests: `sparkplug_test.go` (the codec round trip; a node on a fake
  session: the Will, births, data by exception, commands by alias, read-only, refused, rebirth, a new session's
  bdSeq, NDEATH on close, no reconnect after close).
  Checked live on the demo (rasbora-site migration 088, `spBv1.0/RasboraDemo/*/MetalShop` on the demo's device
  broker): a test host saw NBIRTH / 3 DBIRTH / DDATA by alias with growing seq after its rebirth request; a DCMD
  with commands off - refused; with them on - the relay switched, the command log "Service technician, via Unified
  Namespace (Sparkplug B)", the DDATA of the new value at once.
- **OPC UA** (the third adapter, `internal/opcua`; kind `opcua-server` - `devices/processes/opcua-server`,
  docs/README.md): gopcua's server (v0.9.5, `github.com/gopcua/opcua/server` - security None, anonymous; its
  `NodeNameSpace` can't drop nodes, so the namespace is our own `server.NameSpace` over a snapshot tree swapped on
  a map change): one namespace `OPCUA_NAMESPACE_URI` (urn:rasbora); a process = a folder Objects / Rasbora /
  <folder>, its tags variables in subfolders ("/" in a name); string node ids `p<pid>/<path>` (stable). Attributes:
  Double / Boolean / String by the value, AccessLevel read (+ write for a writable tag), the unit in the
  description, no value - BadWaitingForInitialData, MinimumSamplingInterval = the values' refresh. Subscriptions:
  `Notify` after every values refresh -> `ChangeNotification` of the changed variables. Writes (`SetAttribute`) ->
  the acting person's command; BadNotWritable / BadTypeMismatch / BadUserAccessDenied / BadOutOfRange /
  BadInvalidState / BadInternalError. Env `OPCUA_LISTEN_PORT` (compose 4840; empty - none), `OPCUA_ADVERTISE_HOSTS`
  (the endpoints' host names - the published host's, localhost by default), published on `OPCUA_SERVER_BIND`
  (127.0.0.1) : `OPCUA_SERVER_HOST_PORT` (4840 - keep it equal: the endpoints carry the port). Tests:
  `opcua_test.go` (a real gopcua client: browse to a variable, read, writes off / read-only / type mismatch /
  commands / an interlock, the status). Checked live on the demo (rasbora-site migration 089): the whole tree
  browsed and read from the host, units in the descriptions, a subscription got the changes, a write (writes on)
  -> "Service technician, via SCADA (OPC UA)" in the command log.
- **Stage 4 - a PLC under Rasbora** (2026-12-18): the `drying-oven` process's `oven.control: "plc"` - the oven's
  own controller switches the heater (the band) and trips it (over-temperature), the process writes the set point
  and reads the heater and the trip (`model.ts ovenTick(..., heating)` - an outside controller's heater instead of
  the band); new Library device type `setpoint` (devices/standalone/actuator/setpoint, profile Rasbora-Setpoint -
  Float32 RW); the drying-oven node type supports `setpoint` / `switch` and names the reference PLC program's
  register map (`modbus.registers`: temperature holding 1024, setpoint 1025 - int16 x 0.1; heater coil 0, trip
  coil 1). The demo runs it on OpenPLC Runtime v3 (rasbora-site `demo/openplc/`, `oven_control.st`). OpenPLC's
  Modbus map (its `webserver/core/modbus.cpp`): coil n = `%QX(n/8).(n%8)`, holding n < 1024 = `%QWn`, holding
  1024 + n = `%MWn` (so `%QX100.0` is coil 800, not 0).
- **CANopen** (2026-12-18, both ways, CiA 301 basics):
  - **The software CAN bus**: `cmd/can-hub` (`internal/canhub`, Dockerfile target `can-hub`) - a TCP server whose
    clients are the bus's nodes, each frame (the 16 bytes of a SocketCAN can_frame) to every other client in order;
    env `CAN_HUB_LISTEN`, `_MAX_CLIENTS`. The CAN transport opens a bus named `tcp://host:port` on it (`link.go`:
    `Link` - a SocketCAN socket or a hub connection; `OpenLink` for programs of their own). For a stack without a CAN
    interface or the right to create vcan (root) - the demo on a server.
  - **The CAN transport's exchanges**: `Transport.Exchange(bus, device, req, answerID, timeout)` (the next frame of
    the answer id; one at a time per bus and id) and `Send` - for the CANopen transport, on the same shared bus
    connection as the platform's own nodes (the same counters, frame monitor and devices).
  - **The `canopen` transport** (`internal/transport/canopen`, the master): a device's value is an object (`bus`,
    `nodeId`, `index`, `subindex`, `dataType` bool / int8 ... uint32 / real32, `scale`, `offset` - the profile's
    attributes, the device's properties win), expedited SDO upload / download (segmented - an error), aborts as
    `*AbortError` with CiA 301's texts; NMT "start" to a node on first contact (`CANOPEN_NMT_START`, default true);
    `CANOPEN_SDO_TIMEOUT_MS` (500). PDO values - the CAN transport by COB-ID / byteOffset.
  - **The emulated nodes** - the device emulator's CANopen lines (section "Device emulator"; canopen-sim is gone).
  - **The `canopen-device` adapter** (interface-service `internal/canopen`, `internal/canbus`; kind
    `canopen-device` - devices/processes/canopen-device): Rasbora as a node - the tags as manufacturer objects
    (0x2000-0x5FFF; a record's sub 0 = its count), the mandatory objects (`CANOPEN_VENDOR_ID`, product code / serial
    = the process id), 0x1800 / 0x1A00 for TPDO1 (0x180 + id, the chosen tags, `periodMs`, operational only),
    boot-up, NMT states, heartbeat; an SDO download -> the acting person's command (writes off - 0x06010002; rights
    0x08000020, validation 0x06090030, interlock 0x08000022; no value 0x08000024). The EDS (CiA 306) - `GET
    /canopen/eds/{pid}` -> API `GET /interfaces/canopen/:id/eds` (a file), linked on Communication -> Interfaces.
  - Tests: `can/hub_test.go` (an exchange over the hub, stats), `canopen/canopen_test.go` (the codec; the master
    against a simulated node: scaled write / read back, NMT start, read-only / missing aborts, identity, a timeout),
    interface-service `canopen_test.go` (boot-up, reads incl. a record and the identity, aborts, writes off / on /
    an interlock, NMT start -> TPDO and the operational heartbeat, the EDS).
  - Checked live on the demo (rasbora-site migration 091): the compressor read and written over SDO at node 5 on
    the hub, Rasbora node 32 started by the simulated master, its TPDO (the grid power, the oven's temperature),
    an outside master's SDO reads of node 32, its write refused (writes off), the EDS downloaded.
- Not done: OPC UA security (Basic256Sha256 with a certificate) and user tokens - the library's server has the
  first, not the second; the clients of Sparkplug / OPC UA (the broker, the sessions) are not listed.

## Liveness by the standards - a device's and a node's state (2026-12-20)

Whether a device answers is one signal - EdgeX's own `OperatingState` (UP / DOWN in core-metadata) - set by
the device-service with each bus's own mechanism; a node's state is drawn from its devices'; every interface
says it outward in its own standard. Nothing of Rasbora's own (no counters, no ticks). Plan and journal:
iot `PLAN_LIVENESS.md`.

- **Polled devices** (Modbus, CANopen SDO): the Device SDK's `AllowedFails` / `DeviceDownTimeout`
  (`configuration.yaml`, env `DEVICE_ALLOWED_FAILS` / `DEVICE_DOWN_TIMEOUT_S`, 3 / 10): DOWN after N failed
  requests, the SDK stops asking and retries one read every N s.
- **Heartbeat** (`transport.HeartbeatSource`, the driver's watch `internal/driver/liveness.go`,
  `LIVENESS_CHECK_MS`): CiA 301's heartbeat consumer - CANopen `0x700+node` with the device's
  `heartbeatTimeoutMs` (object 0x1016's consumer time); a node's own CAN heartbeat frame -
  `heartbeatCanId` + `heartbeatTimeoutMs`. Silent longer - `UpdateDeviceOperatingState(DOWN)`, back - UP; a
  node gets one timeout to be heard after a start. CANopen: a boot-up / pre-operational heartbeat - NMT start
  again (Rasbora is the bus's one NMT master; the demo's canopen-sim no longer is).
- **MQTT nodes** (`transport.PresenceSource`): `<root>/<node>/status` - retained `online`, Last Will
  `offline` (the AI camera's firmware publishes both); a node that never announced is not watched this way.
- **Where a node's heartbeat comes from**: node.yaml `bus.heartbeat` {canId, timeoutMs} (control-node 0x301,
  weather-node 0x310, the aquarium's light 0x320 / panel 0x340; 3 s) or a node's own `bus_config.heartbeat`.
  `registry.createNode` puts it on a physical node's devices (`nodeHeartbeat.ts withNodeHeartbeat`);
  `nodeHeartbeatReconcile.ts` - after the project migrations at start - on the devices of nodes installed
  before (EdgeX never updates an existing device's protocols from its yaml), only what is missing.
- **API**: `deviceOperatingStates.ts` - every device's state (loaded at start, kept by core-metadata's system
  events `edgex/system-events/core-metadata/device/#`, `edgexPushBridge.ts`); a change - a `device` event
  `operatingState` and its node republished. `deviceReadErrors.ts` keeps the reason (`readError`; "OperatingState
  is DOWN" does not overwrite it). `POST /devices/values` - `down` (a sensor: no value; an actuator: its
  command, flagged); a physical device's changed value from a batch read is published (the live chart).
- **A node** (`GET /nodes` `liveness` {level, down, total}): its devices whose active registration is
  physical (a simulated twin not judged; a simulation behind a real bus judged) - all DOWN error, some
  warning. `heartbeatStale` (the alarm) = that level gated by `heartbeat_control` (warning / error - only
  whether and the message level; `numberSkippedTicks` not read for a node). The orchestrator's Heartbeating
  Control raises "Node '...' does not answer: N of M devices down". The processes no longer touch node
  heartbeats (`POST /nodes/heartbeat` kept for older projects).
- **UI**: Devices - DOWN an Error with the reason, no value, Read now, the value chart; Nodes - "Devices
  answering" N / M, error / warning from `liveness`; Heartbeating Control - a node's thresholds without ticks.
- **Interfaces** (`interface-service`, the cache's `Down`): Modbus TCP server - exception 0x0B (reads and
  writes; `tagsDeviceDown`); OPC UA - Bad_CommunicationError (value, write, a subscription notified);
  Sparkplug B - the metric `is_null`, a Sparkplug device whose every metric is DOWN - DDEATH, then DBIRTH
  before any DDATA; CANopen node - SDO abort 0x06060000. `OPCUA_ADVERTISE_HOSTS` default localhost,127.0.0.1.

## Sample numbers - what a silence cost (2026-12-29)

A missing reading alone doesn't say whether it was never taken or never arrived. A node may number its samples:
one TPDO with a **boot ID** (UNSIGNED32, another after every start) and a **sample number** (UNSIGNED32: 1, 2, 3..
since the start, counted off the bus too). A jump within one boot = samples taken and not received; another boot
ID = a restart (the uptime can't tell: after a long absence it may be above the last one received). Lost samples
are counted, not recovered - nodes don't buffer.
- **node.yaml**: `bus.samples.tpdo` - the TPDO's number (1 - 4), its objects `behavior: boot-id` / `samples` in that
  order. weather-node (TPDO3, with every AHT20 sample), air-compressor (TPDO1, the demo's). control-node has no
  free TPDO. `withNodeSamples` puts `samplesPdo` on the devices, `nodeHeartbeatReconcile.ts` - on those installed before.
- **Firmware**: `canopen.h` `CoTPDO.onEvent` + `coSendTpdo` (sent with the sample, not on a timer);
  weather-node `boot_id.cpp` - ADC noise (no RNG, no battery, no flash wear). Builds; not tried on a board.
- **device-service**: `canopen/samples.go` - every frame of that TPDO (`can.Transport.Watch`), the breaks;
  `GET /api/v3/nexus/samples` {session, nodes}: `session` - this run, the breaks' ids start over with it.
- **API**: `nodeSamples.ts` (each `NODE_SAMPLES_POLL_MS`), `nodeSampleGaps.ts` (pure): tables `node_sample_state`,
  `node_sample_gaps` (migration 118, `NODE_SAMPLE_GAPS_RETENTION_DAYS`); the last number kept - so what was missed
  while the device-service or the API itself was down is counted too. `GET /nodes` `samples` {missed, restarts -
  24 h, lastAt}, `GET /nodes/:id/sample-gaps`. UI: Nodes - the expanded row.
- **Emulator**: the fault `cut` (the node runs on, nothing gets through) beside `silent` (power lost - a new boot).

## Device emulator - one simulation layer (2026-12-21, iot PLAN_SIMULATION.md)

The principle: a model of the world (the simulation processes) gives its values to devices that stand in for the
real ones on their real protocols, built from their descriptions; Rasbora only ever acts as the master, as in
production. A simulated and a real installation differ by the line's address, not by a code path. (A virtual
device - `backend: virtual`, the API's cache - stays for the demo's mass of devices and computed ones.)

- **`cmd/device-emulator`** (Dockerfile target `device-emulator`, `internal/emulator`): lines from
  `EMULATOR_CONFIG` (YAML - `lines: [{name, modbus | canopen}]`), the node types' descriptions from
  `EMULATOR_LIBRARY` (directories of `<nodeType>/node.yaml`, ":"-separated; the image carries the core's
  `devices/nodes` at `/library/nodes` - a project adds its own by a volume). The config file expands `${VAR}`
  from the environment. Env `EMULATOR_HTTP_LISTEN` (the field
  side), `EMULATOR_STATE_DIR` + `EMULATOR_SAVE_SECONDS` (the values kept, a file per line),
  `EMULATOR_MODBUS_MAX_CLIENTS`, `EMULATOR_MODBUS_IDLE_SECONDS`, `EMULATOR_SILENT_HOLD_MS`.
- **Modbus lines** (`internal/transport/modbus/emulated.go`, `rtuserver.go`): `listen` - `tcp://` (MBAP),
  `rtuovertcp://` (RTU frames over TCP, as a serial device server passes them on) or `rtu://<serial port>` (with
  `baud` / `parity` / `stopBits` - a bench's USB - RS-485 adapter). A unit (`unit` 1-247) is a `nodeType` (its
  node.yaml `modbus.registers`) or its own `registers` (the same shape; `writable: true` - a setting a master may
  write). Answers as the device: an address outside the map or a write to a measurement - exception 02, a unit
  nobody emulates - 0B on TCP (a gateway), silence on RTU; on RTU a bad CRC and a broadcast (unit 0) get no
  answer either.
- **CANopen lines** (`internal/emulator/canopen.go`, `canopen.Server`): `bus` (a hub or an interface),
  `heartbeatMs`, `vendorId`, `nmtMaster` (false where Rasbora is the bus's NMT master), `nodes` - a `nodeType`
  (node.yaml `canopen.objects`: role -> `index`, `subindex`, `dataType`, `writable`, `behavior: uptime` - the
  node counts it itself; `canopen.tpdo`: `number`, `eventMs`, `cobId` beyond TPDO 4, `map` - the roles in order)
  or its own `objects` / `tpdo`. Each node on its own bus connection (rejoined, values kept): NMT, heartbeat,
  expedited SDO - an object it doesn't have aborts 0x06020000 to a write too, a read-only one 0x06010002 - and
  its TPDOs every event timer while Operational (0x1800 / 0x1A00 readable over SDO; `canopen/pdo.go`).
- **MQTT lines** (`internal/emulator/mqtt.go`): `broker`, `root` (the transport's topic root), `nodes` - each
  `node` with its `devices` (`name`, `retained` - a value's state; a media device's frames are not): its own
  client with the Last Will "offline", "online" on connect, a field value published on the device's state topic,
  a set echoed as its state; a silent node leaves the network (status offline) and comes back.
- **The field side** (HTTP, inside the stack's network only): `GET /lines`, `GET /lines/{name}`,
  `POST /lines/{name}/field` (Modbus `{unit, table, register, words | bits}`; CANopen `{node, index, sub, data}`;
  MQTT `{node, device, payload}`), `POST /lines/{name}/fault` (Modbus `{unit, mode: none | silent | exception,
  code}`; CANopen `{node, mode: none | silent | abort, code}` - silent: no heartbeat, no answers, back with its
  boot-up; MQTT `{node, mode: none | silent}`), `GET /health`.
- **The device-service**: a bus record's `emulator` (`transport.BusSettings.Emulator` - the line's URL) marks the
  link emulated. Route `POST /api/v3/nexus/field {device, value}` (`driver/field.go`): the device's transport
  (`transport.FieldWriter` - Modbus, CANopen, MQTT: the broker's record; a media device's value - its frame,
  base64) encodes the value by the device's own mapping and posts it to the
  line's emulator; 409 - the line is real (`ErrNotEmulated`), 503 - the bus records not read yet
  (`ErrBusesPending`, the service just started). The Modbus transport reaches an RS-485 line behind a converter
  as mode `rtuovertcp` (`host`, `port`).
- **The API**: `simulateOverBus` (routes/devices.ts; `fieldWrite.ts`) - the field write, then the device read back
  over the bus; a frame uploaded on a physical media device's page goes to its emulated node (202 - the
  device-service stores it as a real frame).
  Bus records take `emulator` on any transport (`busSettings.ts` `checkEmulator` - http(s), no credentials /
  query); `GET /buses/:id/emulator` (the line's units with this bus's devices by their address - `busUnits.ts`
  `unitOf` - a Modbus unit id, a CANopen node id, an MQTT node), `POST /buses/:id/emulator/fault`
  (`devices.simulate`).
- **No simulated twins** (since 2026-12-21, the plan's stage 5): a device has one EdgeX registration
  (`resolveEdgexName` is its name; `edgex_device_name_simulated` stays in the table, unread - the projects'
  early migrations still write it). A node may turn simulated when the model reaches it - one of its physical
  devices on an emulated line (the rest may be real - hardware in the loop) or none physical
  (`emulatedLines.ts` - the device-service's links and the bus records with an emulator, cached
  `EMULATED_LINES_CACHE_MS`; `busUnits.ts` `reachedByModel`); a standalone physical device the same. The model
  never writes a real line.
- **CANopen PDOs** (`internal/transport/canopen`): a device with `pdo` (the TPDO number) and `pdoOffset` takes
  its value from the node's last TPDO frame - nothing on the bus; COB-ID - TPDO 1 - 4's default or `pdoCobId`; a
  frame older than `pdoMaxAgeMs` (env `CANOPEN_PDO_MAX_AGE_MS`, 3000) is no value; NMT "start" first. Writes
  stay SDO.
- **The UI**: Communication -> Buses - an "Emulated" mark, the bus form's Emulator field, an emulated bus's row
  lists its addresses with what each does (answers / no answer / an exception or an SDO abort) -
  `EmulatorUnits.jsx`.
- **Descriptions**: grid-meter (Janitza UMG 604-PRO's 19000 block), power-meter (UMG 96-PA's, the official
  address list - firmware 3.43, Dok. 2.061.028.3.a; bus type modbus-rtu), air-compressor (`canopen.objects`
  0x2001 pressure, 0x2002 power, 0x2003 relay; bus type canopen); the aquarium project's light node
  (aquarium-light-control - its 0x2000 - 0x210C objects, TPDO1 - 4; firmware 2.0 a CANopen node - the aquarium's
  AGENTS.md). The drying-oven process gives the model's
  temperature to the chamber's probe when it has one (`oven.devices.probe` - the PLC reads it).
- Tests: `emulated_test.go` (the map, exceptions, faults, the field, the kept values), `rtuserver_test.go` (CRC
  of the specification's example), `emulator_test.go` (a line from the Library answering the library's own TCP and
  RTU-over-TCP clients, the config's checks, the compressor's objects, the light's description when the aquarium
  checkout is beside), `canopen_test.go` (a value from a TPDO, the mapping over SDO, a silent node's TPDO grows
  old), `mqtt/field_test.go`, `busSettings.test.ts`, `busUnits.test.ts`.

### The platform's own nodes on CANopen (2026-12-21, the plan's stage 6)

- **`devices/firmware-lib/canopen-node`** - the compact CANopen node for the boards (PlatformIO library,
  `lib_extra_dirs`): NMT with the boot-up, the heartbeat producer (0x1017), an SDO server - expedited and
  segmented (an object longer than 4 bytes - a VISIBLE_STRING, up to 64 bytes) with CiA 301's aborts, TPDOs on
  their event timers in Operational. The C port of the emulator's Go node; CANopenNode doesn't fit an F103's 64 KB
  beside a firmware. `test/run.sh` (the host test), `test/od_check.py` (a firmware's dictionary against its
  node.yaml `canopen`).
- **Firmware 2.0** of every own node - a dictionary in node.yaml `canopen`, `src/od.cpp` binding the board to it,
  `test/host/run.sh`: control-node (node-ID 1 - the mirrors, the air, the Pi's rail in TPDO1 - 4; Rasbora's
  pulse an SDO write of 0x2010, the watchdog unchanged; the fan 0x2011), weather-node (20 - the AHT20 pair, the
  pressure and the light in TPDO1 / 2), the aquarium's light (10) and light panel (11 - its display's text the
  VISIBLE_STRING 0x2011). Not flashed yet; the Pi's devices move with the aquarium's migrations 051 / 052.
- **Segmented SDO in the transport** - `dataType: string` (`segmented.go`): read and written as text, the
  server's object padded with zeros; never in a PDO. The emulator takes `dataType: string, size: N`.
- node.yaml's `bus` of these node types - `canopen` with the heartbeat's `timeoutMs` (CiA 301's 0x700 + node-ID,
  no `canId`).


### Notifications outside the interface (2027-01-01)

`docs/NOTIFICATIONS.md` - the rules, the setup, the webhook's format. `apps/api/src/notify/`: `rules.ts` (pure - who is told
what and when), `engine.ts` (every 15 s: the log's open messages -> problems -> the queue -> sending), `channels.ts` (email,
Telegram, webhook), `telegram.ts` (the bot's incoming side), `message.ts` + `apps/api/locales/` (the words; `notify.test.ts`
checks that each has its translation), `store.ts`. Rights: `service.notify` - the channels; one's own settings - any signed-in
person; taking a problem - `processes.control`. UI: `views/notifications/`, `views/service/NotifyConfigTab.jsx`.

### Names in the languages

`components/TitlesInput.jsx` - one field per language (the Dashboard's folders and cards, the aquarium park's groups); shown with
`localized(titles, fallback)` from `views/dashboard/pageTitle.jsx`: the user's language, else the base name.

### The help (2027-01-01)

`apps/ui/src/components/help/Help.jsx` - one quiet "?" (the header when the page has help - `usePageHelp(topic)`, a large popup's
title - `HelpButton`), a small card, and while it is open a dot on what has an explanation (`helpFor(topic)`): a click there
explains. Its hover ring, and the focus ring of clickable blocks, lie inside the element (`outline-offset: -2px`, style.scss) - a
scrolling or clipping parent cut an edge off an outer one. Nothing else of it is ever seen on a page. The texts are sections of the guide: `<!-- help: <topic> -->` on the line
before a heading (`src/guide.js` `helpTopic`); a topic ending with "_" covers all that begins with it. A message's
explanation - the topic `message:<code>`.
Where it is: every page (`PAGE_TOPICS` in Help.jsx - by the address's first part), the Dashboard - the topic of the component it
shows (`help:` in `registerComponent`, a folder - its component under the cards, else `page.dashboard`), the large popups.
The mark's second word is the guide's page that "More in the guide" opens: `<!-- help: page.nodes platform/devices/nodes -->`; the
core's short texts are all on one page, `docs/guide/platform/help.md`, a package's - on its own pages. Every link of the card opens
a new tab - the popup or the form the person is at keeps its state (the user). A page or a component without a text shows no "?".
Check: `node scripts/help-check.mjs --part ../rasbora-aquarium` - every topic the code names is told in four languages, no
text is unused, every target page exists.

### Saved states (Service -> Database, 2027-01-01)

`apps/api/src/systemStamps.ts`. Apply makes the configuration equal to the saved one row by row (upsert by the primary key,
delete what the state lacks, parents first, one transaction) - it used to TRUNCATE ... CASCADE, which took the history, the logs,
the AI conversations and the Dashboard with it. Roles, role members, the Dashboard's cards and the light templates are in a state;
one saved before them leaves them alone. A state is applied only with the same migrations (`compatible` in the list), else kept,
downloaded or deleted. Plugins have `ctx.systemStates` (`list`, `save(name, createdAt?)`, `remove`).
