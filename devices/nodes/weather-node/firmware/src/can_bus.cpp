// The board's CAN controller - see can_bus.h; the bit rate in config.h.
// UNTESTED against real hardware (config.h's own header note).
#include "can_bus.h"
#include "config.h"

#include <string.h>

#include <STM32_CAN.h>

static STM32_CAN can1(CAN1, DEF);

void canBusInit() {
  can1.begin();
  can1.setBaudRate(CAN_BITRATE);
}

void canBusPoll(void (*handler)(uint32_t id, const uint8_t *data, uint8_t len)) {
  CAN_message_t msg;
  while (can1.read(msg)) handler(msg.id, msg.buf, msg.len);
}

void canBusSend(uint32_t id, const uint8_t *data, uint8_t len) {
  CAN_message_t msg;
  msg.id = id;
  msg.len = len;
  memcpy(msg.buf, data, len);
  can1.write(msg);
}
