#pragma once

// The weather node's CANopen object dictionary (node.yaml `canopen` - the same
// objects and TPDOs the device emulator builds the node from).

#include <stdint.h>

struct CoObject;
struct CoTPDO;

// boot - this start's ID (boot_id.h).
void odInit(uint8_t nodeId, uint32_t boot);
// The readings into their objects (each when its sensor gave one) and the uptime;
// odSetEnv is also the node's next sample number, sent at once (TPDO3).
void odSetEnv(float temperatureC, float humidityPercent);
void odSetPressure(float pressureHpa);
void odSetLight(uint16_t raw);
void odRefresh(unsigned long now);

// The dictionary's tables (a host check against node.yaml).
const CoObject *odObjects(uint16_t *count);
const CoTPDO *odTPDOs(uint8_t *count);
