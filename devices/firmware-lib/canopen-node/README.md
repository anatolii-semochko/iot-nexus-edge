# nexus-edge-canopen-node

A compact CANopen node (CiA 301) for the platform's own boards (iot
PLAN_SIMULATION.md stage 6, 2026-12-21): the NMT state machine with its
boot-up message, the heartbeat producer (0x1017), an expedited SDO server with
CiA 301's abort codes, transmit PDOs on their event timers (Operational only).
The C port of the device emulator's Go node (`apps/device-service/internal/
transport/canopen/server.go`, `pdo.go`) - the behaviour Rasbora's CANopen
transport is tested against. Not served: segmented / block SDO, SYNC, EMCY,
LSS, RPDOs. A few KB of flash - it fits an STM32F103C8 beside a firmware, where
the CANopenNode stack doesn't.

A board gives it its object dictionary (`CoObject[]` - each object bound to a
variable, a write's handler), its TPDOs (`CoTPDO[]`) and its CAN send function
(`coInit`), passes every received frame (`coReceive`) and calls `coProcess`
every loop. The dictionary is the node type's `node.yaml` `canopen` - each
firmware checks its own against it (its `test/host`).
A TPDO marked `onEvent` goes when the board asks (`coSendTpdo` - with a new
sample) instead of on its timer.

- PlatformIO: `lib_extra_dirs` naming `devices/firmware-lib` (the core's
  firmwares), the sibling checkout's for a project's (nexus-edge-aquarium).
- `test/run.sh` - the host check (g++); `test/od_check.py` - a firmware's
  dictionary (its od_dump output) against its node.yaml `canopen`.
