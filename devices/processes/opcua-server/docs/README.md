# OPC UA Server (process kind)

CORE Library process kind (iot AGENTS_TO_DO.md 2026-12-18): **Nexus Edge as an OPC UA server** - the third adapter
of the `interface-service` (apps/interface-service, `internal/opcua`), after the Modbus TCP server and Sparkplug B:
the same idea - a map of tags over the devices, a write from outside = a person's command.

## The map (the config)

- `folder` - the process's folder under the server's namespace (`OPCUA_NAMESPACE_URI`, default `urn:nexus-edge`):
  Objects -> NexusEdge -> <folder>. Default - the process's name.
- `writes` - the master switch for writes from outside (default off).
- `tags` - each: `name` (the variable's path; "/" makes subfolders), `deviceId`, `write`, `unit` (in the
  description), `description`. A name taken by another tag or a folder - left out with a warning.

## What a client sees

- Node ids: `ns=<the namespace's index>;s=p<process id>/<name>` (folders: the path so far) - stable across
  restarts and map changes.
- Variables: Double (numbers), Boolean (switches), String (text); AccessLevel read, + write for a writable tag;
  no value yet - BadWaitingForInitialData. Subscriptions get a change as the values are re-read
  (`INTERFACE_VALUES_REFRESH_MS` - the MinimumSamplingInterval).
- A Write: writes off or a read-only tag - BadNotWritable; a value of the wrong type - BadTypeMismatch; the device's
  command refused by the rights - BadUserAccessDenied, by its validation - BadOutOfRange, by an interlock -
  BadInvalidState; the API down - BadInternalError.
- Security: None, anonymous sessions (the library's server has no user tokens yet) - publish the port on this
  machine or a trusted network only (`OPCUA_SERVER_BIND`).

## The process's panel

Metrics: serving, the endpoint, the folder's node id, tags, writes enabled, requests (value reads and writes),
writes done, refused, errors, the last request. Warnings: the map's problems.
