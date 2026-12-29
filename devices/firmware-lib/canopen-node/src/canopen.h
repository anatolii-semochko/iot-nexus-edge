#pragma once

// A compact CANopen node (CiA 301; iot PLAN_SIMULATION.md stage 6, 2026-12-21) -
// what the board needs and no more: the NMT state machine with its boot-up
// message, the heartbeat producer (0x1017), an expedited SDO server over the
// object dictionary and transmit PDOs on their event timers. The C port of the
// device emulator's node (nexus-edge apps/device-service internal/transport/
// canopen server.go, pdo.go) - the same behaviour Rasbora was tested against.
// An object longer than 4 bytes (a VISIBLE_STRING - a display's text) goes over
// segmented SDO; a shorter text written to it is padded with zeros. Not served:
// block SDO, SYNC, EMCY, LSS, RPDOs (the set points come over SDO).

#include <stdint.h>

// An object's access.
enum CoAccess : uint8_t { CO_RO = 0, CO_RW = 1 };

// An entry of the object dictionary: its index / sub-index, its size in bytes
// (1, 2 or 4; more - a VISIBLE_STRING of that size), the variable it lives in
// (little endian, as on the bus) and, for
// a writable one, what a write does (false - refused: abort 0x06090030, value
// range exceeded; the variable is left as it was).
struct CoObject {
  uint16_t index;
  uint8_t sub;
  uint8_t size;
  CoAccess access;
  void *data;
  bool (*onWrite)(const CoObject *o, const uint8_t *bytes);
};

// A mapped object of a TPDO: its index / sub-index (looked up in the dictionary).
struct CoMap {
  uint16_t index;
  uint8_t sub;
};

// A transmit PDO: its COB-ID, its event timer and the objects it carries, in order.
struct CoTPDO {
  uint32_t cobId;
  uint16_t eventMs;
  uint8_t count;
  const CoMap *map;
  unsigned long lastSentAt;
  // sent only as the node asks (coSendTpdo - a new sample), not on the timer; eventMs then says how often that is
  bool onEvent = false;
  bool due = false;
};

// NMT states as the heartbeat carries them.
enum CoNmtState : uint8_t { CO_BOOTUP = 0x00, CO_STOPPED = 0x04, CO_OPERATIONAL = 0x05, CO_PRE_OPERATIONAL = 0x7F };

// The frame the node sends - the board's CAN driver.
typedef void (*CoSend)(uint32_t id, const uint8_t *data, uint8_t len);

void coInit(uint8_t nodeId, CoObject *objects, uint16_t objectCount, CoTPDO *tpdos, uint8_t tpdoCount,
            uint16_t *heartbeatMs, CoSend send);
// One received frame; true - it was CANopen's (NMT, this node's SDO).
bool coReceive(uint32_t id, const uint8_t *data, uint8_t len);
// The heartbeat and the TPDOs due - call every loop.
void coProcess(unsigned long now);
// An onEvent TPDO (its place in the table) is due - it goes with the next coProcess, in Operational.
void coSendTpdo(uint8_t index);
CoNmtState coState();
