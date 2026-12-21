// The control node's object dictionary - see od.h and node.yaml `canopen`.
#include "od.h"

#include <math.h>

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

// --- the board's values (the manufacturer-specific area) ---
static uint32_t uptimeS;                        // 0x2000
static float temperatureC = NAN, humidity = NAN;  // 0x2001, 0x2002
static uint8_t leds[3];                           // 0x2003 1..3 - green, yellow, red
static uint8_t buzzer, button;                    // 0x2004, 0x2005
static float piV = NAN, piA = NAN, piW = NAN;     // 0x2007 - 0x2009
static uint8_t fanDuty, fanFailsafe;              // 0x200A, 0x200B
static float busV = NAN, busA = NAN, busW = NAN;  // 0x200C - 0x200E
static uint8_t pulse;                             // 0x2010
static uint8_t fanCommand;                        // 0x2011

static bool pulseArrived = false, fanArrived = false;

static bool writePulse(const CoObject *, const uint8_t *) {
  pulseArrived = true;
  return true;
}

static bool writeFan(const CoObject *, const uint8_t *b) {
  if (b[0] > 100) return false;
  fanArrived = true;
  return true;
}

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
    {0x2003, 1, 1, CO_RO, &leds[0], nullptr},
    {0x2003, 2, 1, CO_RO, &leds[1], nullptr},
    {0x2003, 3, 1, CO_RO, &leds[2], nullptr},
    {0x2004, 0, 1, CO_RO, &buzzer, nullptr},
    {0x2005, 0, 1, CO_RO, &button, nullptr},
    {0x2007, 0, 4, CO_RO, &piV, nullptr},
    {0x2008, 0, 4, CO_RO, &piA, nullptr},
    {0x2009, 0, 4, CO_RO, &piW, nullptr},
    {0x200A, 0, 1, CO_RO, &fanDuty, nullptr},
    {0x200B, 0, 1, CO_RO, &fanFailsafe, nullptr},
    {0x200C, 0, 4, CO_RO, &busV, nullptr},
    {0x200D, 0, 4, CO_RO, &busA, nullptr},
    {0x200E, 0, 4, CO_RO, &busW, nullptr},
    {0x2010, 0, 1, CO_RW, &pulse, writePulse},
    {0x2011, 0, 1, CO_RW, &fanCommand, writeFan},
};

// the TPDOs (node.yaml canopen.tpdo): COB-IDs of the pre-defined connection set + the node-ID
static const CoMap tpdo1[] = {{0x2001, 0}, {0x2002, 0}};
static const CoMap tpdo2[] = {{0x2003, 1}, {0x2003, 2}, {0x2003, 3}, {0x2004, 0}, {0x2005, 0}, {0x200A, 0}, {0x200B, 0}};
static const CoMap tpdo3[] = {{0x2007, 0}, {0x2008, 0}};
static const CoMap tpdo4[] = {{0x2009, 0}};
static CoTPDO tpdos[] = {
    {0x180, SENSOR_READ_INTERVAL_MS, 2, tpdo1, 0},
    {0x280, MIRROR_TX_INTERVAL_MS, 7, tpdo2, 0},
    {0x380, POWER_READ_INTERVAL_MS, 2, tpdo3, 0},
    {0x480, POWER_READ_INTERVAL_MS, 1, tpdo4, 0},
};

// the chip's unique id (96 bits at 0x1FFFF7E8 on an STM32F103), folded into the serial number
static uint32_t chipSerial() {
  const uint32_t *uid = (const uint32_t *)0x1FFFF7E8;
  return uid[0] ^ uid[1] ^ uid[2];
}

void odInit(uint8_t nodeId) {
  serialNumber = chipSerial();
  for (uint8_t t = 0; t < sizeof(tpdos) / sizeof(tpdos[0]); t++) tpdos[t].cobId += nodeId;
  coInit(nodeId, objects, sizeof(objects) / sizeof(objects[0]), tpdos, sizeof(tpdos) / sizeof(tpdos[0]), &heartbeatMs,
         canBusSend);
}

bool odTakePulse() {
  bool p = pulseArrived;
  pulseArrived = false;
  return p;
}

bool odTakeFanCommand(uint8_t *percent) {
  if (!fanArrived) return false;
  fanArrived = false;
  *percent = fanCommand;
  return true;
}

void odSetEnv(float t, float h) {
  temperatureC = t;
  humidity = h;
}

void odSetMirrors(bool green, bool yellow, bool red, bool buzzerOn, bool buttonPressed, uint8_t duty, bool failsafe) {
  leds[0] = green;
  leds[1] = yellow;
  leds[2] = red;
  buzzer = buzzerOn;
  button = buttonPressed;
  fanDuty = duty;
  fanFailsafe = failsafe;
}

void odSetPower(uint8_t index, float volts, float amps, float watts) {
  if (index == 0) {
    piV = volts;
    piA = amps;
    piW = watts;
  } else {
    busV = volts;
    busA = amps;
    busW = watts;
  }
}

void odRefresh(unsigned long now) { uptimeS = now / 1000; }

const CoObject *odObjects(uint16_t *count) {
  *count = sizeof(objects) / sizeof(objects[0]);
  return objects;
}

const CoTPDO *odTPDOs(uint8_t *count) {
  *count = sizeof(tpdos) / sizeof(tpdos[0]);
  return tpdos;
}
