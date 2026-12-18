# CANopen Device (process kind)

CORE Library process kind (iot AGENTS_TO_DO.md 2026-12-18): **Nexus Edge as a CANopen node** (CiA 301) on a CAN bus -
the fourth adapter of the `interface-service` (apps/interface-service, `internal/canopen`), on the same idea as the
Modbus TCP server, Sparkplug B and OPC UA: a map of tags over the devices, a write from outside = a person's command.

## The map (the config)

- `bus` - a SocketCAN interface (`can0`) or the software bus of a stack without one (`tcp://can-hub:7000` - the
  device-service's `cmd/can-hub`); `nodeId` 1-127; `heartbeatMs` (1000).
- `writes` - the master switch for SDO writes (default off).
- `tpdo` - TPDO1 (COB-ID 0x180 + node id): `tags` (at most 8 bytes together), `periodMs` (1000); sent while operational.
- `tags` - each: `name`, `deviceId`, `index` (the manufacturer area 0x2000-0x5FFF), `subindex` (0 - a variable;
  above - a record's field, its sub 0 the count), `dataType` (bool, int8 ... uint32, real32 - default), `scale`
  (raw = value / scale), `write`, `description`.

## What a master sees

- Boot-up (0x700 + id, 0x00), then pre-operational; NMT: start - operational (the TPDO sent), stop - stopped (no
  SDO answered), pre-operational, reset node / communication - a new boot-up. The heartbeat carries the state.
- Expedited SDO (up to 4 bytes) on 0x600 / 0x580 + id: the mandatory objects (0x1000 device type, 0x1001 error
  register, 0x1017 heartbeat time, 0x1018 identity - `CANOPEN_VENDOR_ID`, the process id as product code and
  serial), 0x1800 / 0x1A00 (the TPDO's communication and mapping), the tags.
- Aborts: no such object 0x06020000; read-only / writes off 0x06010002; a length that doesn't match the type
  0x06070010; no value yet 0x08000024; the command refused by the rights 0x08000020, by validation 0x06090030, by an
  interlock 0x08000022; segmented transfers are not served (0x08000020).
- The EDS (CiA 306) of the dictionary: Communication -> Interfaces, or `GET /interfaces/canopen/:processId/eds`.

## The process's panel

Metrics: serving (on its bus), the node, its NMT state, tags, writes enabled, SDO requests, writes, refused, errors,
PDOs sent. Warnings: the map's problems, not on its bus.
