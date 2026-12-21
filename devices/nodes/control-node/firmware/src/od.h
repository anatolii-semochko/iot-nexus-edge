#pragma once

// The control node's CANopen object dictionary (node.yaml `canopen` - the same
// objects and TPDOs the device emulator builds the node from): the board's
// values bound to their objects; Nexus Edge's pulse and the fan command arrive
// as SDO writes.

#include <stdint.h>

struct CoObject;
struct CoTPDO;

void odInit(uint8_t nodeId);
// Since the last call: an SDO write of the pulse (0x2010) arrived; a fan command (0x2011) - true and its %.
bool odTakePulse();
bool odTakeFanCommand(uint8_t *percent);

// The board's live values into their objects.
void odSetEnv(float temperatureC, float humidityPercent);
void odSetMirrors(bool green, bool yellow, bool red, bool buzzer, bool button, uint8_t fanDuty, bool fanFailsafe);
// index 0 - the Pi's 5 V rail (INA226 #1), 1 - the CAN bus 24 V (#2); NaN - no value
void odSetPower(uint8_t index, float volts, float amps, float watts);
void odRefresh(unsigned long now);

// The dictionary's tables (a host check against node.yaml).
const CoObject *odObjects(uint16_t *count);
const CoTPDO *odTPDOs(uint8_t *count);
