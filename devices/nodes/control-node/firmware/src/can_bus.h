#pragma once

#include <stdint.h>

// The board's CAN controller (pazi88/STM32_CAN - the de-facto standard
// classic-CAN driver for STM32duino's bxCAN peripheral on F1-series parts) -
// raw frames for the CANopen node (the core's firmware library, canopen.h).

void canBusInit();
// Non-blocking - every frame received since the last call, to the handler.
void canBusPoll(void (*handler)(uint32_t id, const uint8_t *data, uint8_t len));
void canBusSend(uint32_t id, const uint8_t *data, uint8_t len);
