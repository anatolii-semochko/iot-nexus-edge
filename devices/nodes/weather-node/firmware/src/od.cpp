// The weather node's object dictionary - see od.h and node.yaml `canopen`.
#include "od.h"

#include "can_bus.h"
#include "canopen.h"
#include "config.h"

// --- the communication objects (CiA 301) ---
static uint32_t deviceType = 0;  // 0x1000 - no device profile
static uint8_t errorRegister = 0;  // 0x1001
static uint16_t heartbeatMs = CANOPEN_HEARTBEAT_MS;  // 0x1017
static uint8_t identityCount = 4;
static uint32_t vendorId = CANOPEN_VENDOR_ID, productCode = CANOPEN_PRODUCT_CODE, revision = FIRMWARE_REVISION,
                serialNumber = 0;  // 0x1018 1..4

// --- the readings (the manufacturer-specific area) ---
static uint32_t uptimeS;   // 0x2000
static float temperatureC;  // 0x2001
static float humidity;      // 0x2002
static float pressureHpa;   // 0x2003
static uint16_t light;      // 0x2004
static uint32_t bootId;     // 0x2007 - another one after every start
static uint32_t samples;    // 0x2008 - the AHT20 samples since the start

static bool acceptAny(const CoObject *, const uint8_t *) { return true; }

static CoObject objects[] = {
    {0x1000, 0, 4, CO_RO, &deviceType, nullptr},
    {0x1001, 0, 1, CO_RO, &errorRegister, nullptr},
    {0x1017, 0, 2, CO_RW, &heartbeatMs, acceptAny},
    {0x1018, 0, 1, CO_RO, &identityCount, nullptr},
    {0x1018, 1, 4, CO_RO, &vendorId, nullptr},
    {0x1018, 2, 4, CO_RO, &productCode, nullptr},
    {0x1018, 3, 4, CO_RO, &revision, nullptr},
    {0x1018, 4, 4, CO_RO, &serialNumber, nullptr},
    {0x2000, 0, 4, CO_RO, &uptimeS, nullptr},
    {0x2001, 0, 4, CO_RO, &temperatureC, nullptr},
    {0x2002, 0, 4, CO_RO, &humidity, nullptr},
    {0x2003, 0, 4, CO_RO, &pressureHpa, nullptr},
    {0x2004, 0, 2, CO_RO, &light, nullptr},
    {0x2007, 0, 4, CO_RO, &bootId, nullptr},
    {0x2008, 0, 4, CO_RO, &samples, nullptr},
};

// the TPDOs (node.yaml canopen.tpdo): COB-IDs of the pre-defined connection set + the node-ID
static const CoMap tpdo1[] = {{0x2001, 0}, {0x2002, 0}};
static const CoMap tpdo2[] = {{0x2003, 0}, {0x2004, 0}};
static const CoMap tpdo3[] = {{0x2007, 0}, {0x2008, 0}};
static const uint8_t SAMPLES_TPDO = 2;  // its place below
static CoTPDO tpdos[] = {
    {0x180, ENV_READ_INTERVAL_MS, 2, tpdo1, 0},
    {0x280, LIGHT_READ_INTERVAL_MS, 2, tpdo2, 0},
    {0x380, ENV_READ_INTERVAL_MS, 2, tpdo3, 0, true},
};

// the chip's unique id (96 bits at 0x1FFFF7E8 on an STM32F103), folded into the serial number
static uint32_t chipSerial() {
  const uint32_t *uid = (const uint32_t *)0x1FFFF7E8;
  return uid[0] ^ uid[1] ^ uid[2];
}

void odInit(uint8_t nodeId, uint32_t boot) {
  bootId = boot;
  serialNumber = chipSerial();
  for (uint8_t t = 0; t < sizeof(tpdos) / sizeof(tpdos[0]); t++) tpdos[t].cobId += nodeId;
  coInit(nodeId, objects, sizeof(objects) / sizeof(objects[0]), tpdos, sizeof(tpdos) / sizeof(tpdos[0]), &heartbeatMs,
         canBusSend);
}

void odSetEnv(float t, float h) {
  temperatureC = t;
  humidity = h;
  samples++;
  coSendTpdo(SAMPLES_TPDO);
}

void odSetPressure(float p) { pressureHpa = p; }

void odSetLight(uint16_t raw) { light = raw; }

void odRefresh(unsigned long now) { uptimeS = now / 1000; }

const CoObject *odObjects(uint16_t *count) {
  *count = sizeof(objects) / sizeof(objects[0]);
  return objects;
}

const CoTPDO *odTPDOs(uint8_t *count) {
  *count = sizeof(tpdos) / sizeof(tpdos[0]);
  return tpdos;
}
