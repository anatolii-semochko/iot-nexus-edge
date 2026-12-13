// Thin wrapper around the STM32_CAN library (pazi88/STM32_CAN, the
// de-facto standard classic-CAN driver for STM32duino's bxCAN peripheral
// on F1-series parts) - isolates the rest of this firmware from that
// library's own API shape, and gives one place to change bus speed/
// filtering if that library's interface ever changes.
//
// Byte layout for every frame matches apps/device-service's own
// little-endian CAN codec exactly (internal/transport/can/codec.go) -
// canId/byteOffset attributes on a real (non-virtual) EdgeX device
// profile would read these frames correctly with no translation.
#pragma once

#include <stdint.h>

void canBusInit();

// Non-blocking - drains every frame received since the last poll.
// `pulseReceived` - a CAN_ID_PULSE frame arrived (payload never inspected,
// only its arrival matters). `fanCommandReceived` + `fanPercent` - the
// latest CAN_ID_FAN_COMMAND frame (Uint32 @0). Other ids are discarded.
void canBusPoll(bool *pulseReceived, bool *fanCommandReceived, uint8_t *fanPercent);

// Single-value telemetry frames (CAN_ID_HEARTBEAT, CAN_ID_BUZZER,
// CAN_ID_BUTTON - see config.h) - fire-and-forget, no peer ACK awaited
// beyond what the CAN hardware itself guarantees.
void canSendUint32(uint32_t id, uint32_t value);
void canSendBool(uint32_t id, bool value);

// CAN_ID_ENV packs two Float32 fields (temperature @ byte offset 0,
// humidity @ byte offset 4) into one 8-byte frame - sent as a single
// frame, not two separate sends, since two sends to the same id would
// just overwrite each other on the receive side's own "latest frame per
// id" cache (apps/device-service's busConn.go). `hasHumidity` false
// zero-fills the humidity field and the reader (nexus-edge-aquarium's
// plugins/control-node/process.ts, via its own humidityDeviceId being
// absent for a DS18B20-only bring-up instance) simply never reads it.
void canSendEnv(float temperatureC, float humidityPercent, bool hasHumidity);

// CAN_ID_LEDS packs three Bool fields (green @0, yellow @1, red @2) -
// same one-frame reasoning as canSendEnv above. Mirror-only: NexusEdge
// never writes to this id, it only ever reads the state this firmware
// already autonomously decided (see led_state.h).
void canSendLeds(bool green, bool yellow, bool red);

// Two Float32 fields @0 / @4 (CAN_ID_PI_POWER_VI, CAN_ID_BUS_POWER_VI:
// voltage, current) and one Float32 @0 (power). NaN = no value.
void canSendFloatPair(uint32_t id, float first, float second);
void canSendFloat(uint32_t id, float value);

// CAN_ID_FAN_STATE: applied duty Uint32 @0 (%), failsafe Bool @4.
void canSendFanState(uint8_t dutyPercent, bool failsafe);
