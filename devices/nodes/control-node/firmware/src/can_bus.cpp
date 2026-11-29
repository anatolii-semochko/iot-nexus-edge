// Implementation notes for whoever builds this: uses the STM32_CAN
// library (pazi88/STM32_CAN on PlatformIO/Arduino Library Manager - see
// ../platformio.ini) for the F103's CAN1 peripheral (fixed hardware pins
// PA11 RX / PA12 TX, `DEF` pin mapping).

#include "can_bus.h"
#include "config.h"

#include <string.h>

#include <STM32_CAN.h>

static STM32_CAN can1(CAN1, DEF);

void canBusInit() {
  // Automatic Bus-Off recovery (bxCAN's own ABOM feature) - the
  // library's own STM32_CAN::init() (constructor path) explicitly
  // defaults this to DISABLE (setAutoBusOffRecovery(false),
  // STM32_CAN.cpp), so without this call a transient bus error burst
  // (25+ TX/RX errors - possible even on a short, well-terminated bus
  // from a single noise event) permanently stops this node from
  // sending OR receiving anything, including CAN_ID_PULSE, until the
  // board is power-cycled (found live 2026-08-27 - intermittent
  // "pulse lost" LED state with no corresponding gap on the
  // NexusEdge/Raspberry Pi side, only recoverable by cutting power to
  // the STM32 - the textbook bxCAN bus-off symptom). Must be called
  // before begin() - HAL_CAN_Init() (called from inside begin()) reads
  // this flag once, at init time, not checked again after.
  can1.setAutoBusOffRecovery(true);
  can1.begin();
  can1.setBaudRate(CAN_BITRATE);
}

void canBusPoll(bool *pulseReceived, bool *fanCommandReceived, uint8_t *fanPercent) {
  // STM32_CAN buffers received frames internally - drain everything
  // pending; if several frames of one id queued up, the latest wins.
  *pulseReceived = false;
  *fanCommandReceived = false;
  CAN_message_t msg;
  while (can1.read(msg)) {
    if (msg.id == CAN_ID_PULSE) {
      *pulseReceived = true;
    } else if (msg.id == CAN_ID_FAN_COMMAND && msg.len >= 1) {
      // Uint32 little-endian; anything above 255 is "100 %+" anyway
      uint32_t v = msg.buf[0];
      if (msg.len >= 4) v |= ((uint32_t)msg.buf[1] << 8) | ((uint32_t)msg.buf[2] << 16) | ((uint32_t)msg.buf[3] << 24);
      *fanPercent = v > 255 ? 255 : (uint8_t)v;
      *fanCommandReceived = true;
    }
  }
}

static void sendFrame(uint32_t id, const uint8_t *data, uint8_t len) {
  CAN_message_t msg;
  msg.id = id;
  msg.len = len;
  for (uint8_t i = 0; i < len; i++) msg.buf[i] = data[i];
  can1.write(msg);
}

void canSendUint32(uint32_t id, uint32_t value) {
  uint8_t buf[4];
  buf[0] = (uint8_t)(value);
  buf[1] = (uint8_t)(value >> 8);
  buf[2] = (uint8_t)(value >> 16);
  buf[3] = (uint8_t)(value >> 24);
  sendFrame(id, buf, 4);
}

void canSendBool(uint32_t id, bool value) {
  uint8_t buf[1] = {(uint8_t)(value ? 1 : 0)};
  sendFrame(id, buf, 1);
}

void canSendEnv(float temperatureC, float humidityPercent, bool hasHumidity) {
  uint8_t buf[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  uint32_t tempBits;
  memcpy(&tempBits, &temperatureC, 4);
  buf[0] = (uint8_t)(tempBits);
  buf[1] = (uint8_t)(tempBits >> 8);
  buf[2] = (uint8_t)(tempBits >> 16);
  buf[3] = (uint8_t)(tempBits >> 24);

  if (hasHumidity) {
    uint32_t humidityBits;
    memcpy(&humidityBits, &humidityPercent, 4);
    buf[4] = (uint8_t)(humidityBits);
    buf[5] = (uint8_t)(humidityBits >> 8);
    buf[6] = (uint8_t)(humidityBits >> 16);
    buf[7] = (uint8_t)(humidityBits >> 24);
  }

  sendFrame(CAN_ID_ENV, buf, 8);
}

void canSendLeds(bool green, bool yellow, bool red) {
  uint8_t buf[3] = {(uint8_t)(green ? 1 : 0), (uint8_t)(yellow ? 1 : 0), (uint8_t)(red ? 1 : 0)};
  sendFrame(CAN_ID_LEDS, buf, 3);
}

static void putFloat(uint8_t *buf, float value) {
  uint32_t bits;
  memcpy(&bits, &value, 4);
  buf[0] = (uint8_t)(bits);
  buf[1] = (uint8_t)(bits >> 8);
  buf[2] = (uint8_t)(bits >> 16);
  buf[3] = (uint8_t)(bits >> 24);
}

void canSendFloatPair(uint32_t id, float first, float second) {
  uint8_t buf[8];
  putFloat(buf, first);
  putFloat(buf + 4, second);
  sendFrame(id, buf, 8);
}

void canSendFloat(uint32_t id, float value) {
  uint8_t buf[4];
  putFloat(buf, value);
  sendFrame(id, buf, 4);
}

void canSendFanState(uint8_t dutyPercent, bool failsafe) {
  uint8_t buf[5] = {dutyPercent, 0, 0, 0, (uint8_t)(failsafe ? 1 : 0)};
  sendFrame(CAN_ID_FAN_STATE, buf, 5);
}
