#pragma once

#include <stdint.h>

// The board's CAN controller (STM32_CAN) - raw frames for the CANopen node
// (the core's firmware library, canopen.h).

void canBusInit();
// Every frame received since the last call, to the handler.
void canBusPoll(void (*handler)(uint32_t id, const uint8_t *data, uint8_t len));
void canBusSend(uint32_t id, const uint8_t *data, uint8_t len);
