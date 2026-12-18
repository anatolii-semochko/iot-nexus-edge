# Sparkplug B Edge Node (process kind)

CORE Library process kind (iot AGENTS_TO_DO.md 2026-12-18): **Nexus Edge on an MQTT Unified Namespace**. The process
is one Sparkplug B edge node; the `interface-service` (apps/interface-service, `internal/sparkplug`) publishes it to
`SPARKPLUG_BROKER_URL` - the second adapter after the Modbus TCP server, on the same idea: a map of tags over the
devices, a write from outside = a person's command.

## The map (the config)

- `groupId`, `edgeNodeId` - the node's place: `spBv1.0/<groupId>/<type>/<edgeNodeId>[/<device>]` (no `+ / #`). Two
  processes with one group / node - the older keeps it, the other gets a warning.
- `commands` - the master switch for a host's writes (default off). A rebirth request always works.
- `tags` - each: `name` (the metric's name; "/" makes folders in a host), `deviceId`, `device` (the Sparkplug device
  it is published under; none - a metric of the node itself), `write`, `description`.

## What a host sees (Sparkplug 3.0)

- A session per node, its **NDEATH** the MQTT Will (QoS 1, bdSeq); **bdSeq** (Int64) starts at 0 and grows by one on
  every new connection (0 after 255); an intentional stop publishes NDEATH first.
- **NBIRTH** (seq 0): `bdSeq`, `Node Control/Rebirth` (false), the node's metrics; then a **DBIRTH** per device -
  every metric with its name and alias, its type (a number - Double, a switch - Boolean, text - String), a value
  not known yet - null.
- **NDATA / DDATA** by exception: only the metrics that changed, by alias; seq 0-255 across every message.
- A changed map, a value changing type, or a host's `Node Control/Rebirth` = true (NCMD) - the births again in the
  same session.
- **NCMD / DCMD** (subscribed QoS 1): each metric (by name or alias) of a writable tag - `PUT /devices/:id` as the
  person in the process's **Acts as** (rights, command log "via" the process, interlocks); a refusal is kept with
  its reason on Communication -> Interfaces.

## The process's panel

Metrics: serving (the session open and born), the topic, bdSeq, tags, commands enabled, births, data messages,
commands, refused, errors, the last publish and error. Warnings: the map's problems, no broker.
