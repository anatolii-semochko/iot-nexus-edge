#pragma once

// The weather node's CANopen object dictionary (node.yaml `canopen` - the same
// objects and TPDOs the device emulator builds the node from).

#include <stdint.h>

struct CoObject;
struct CoTPDO;

void odInit(uint8_t nodeId);
// The readings into their objects (each when its sensor gave one) and the uptime.
void odSetEnv(float temperatureC, float humidityPercent);
void odSetPressure(float pressureHpa);
void odSetLight(uint16_t raw);
void odRefresh(unsigned long now);

// The dictionary's tables (a host check against node.yaml).
const CoObject *odObjects(uint16_t *count);
const CoTPDO *odTPDOs(uint8_t *count);
