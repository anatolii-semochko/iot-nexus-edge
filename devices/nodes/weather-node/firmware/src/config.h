// All tunable values live here, same convention as
// `../../control-node/firmware/src/config.h` ("ВСІ часові таймери,
// затримки, частоти та інше ПРОПИШИ В КОНСТАНТИ!", AGENTS_TO_DO.md
// 2026-08-09, kept for every board built since).
//
// UNTESTED on real hardware as of writing (Node Weather Control.txt,
// AGENTS_TO_DO.md 2026-08-23 - components ordered, not yet arrived) -
// written against the STM32duino + PlatformIO toolchain, logic reasoned
// through but not yet build/flash-verified. See ../README.md before
// flashing.
#pragma once

// ---------------------------------------------------------------------
// Pin assignments (Blue Pill / STM32F103C8T6) - see ../README.md and
// ../../docs/wiring.md for the full schematic-in-text.
// ---------------------------------------------------------------------

// CAN1 uses fixed hardware pins PA11 (RX) / PA12 (TX) - not configurable.

// I2C1 (AHT20 + BMP280, shared bus) - default I2C1 pins.
#define PIN_I2C1_SCL PB6
#define PIN_I2C1_SDA PB7

// Photoresistor voltage-divider tap - ADC-capable pin.
#define PIN_LIGHT_ADC PA0

// ---------------------------------------------------------------------
// CAN bus - arbitration IDs and bus speed.
// ---------------------------------------------------------------------

// Matches control-node's own default - see ../../docs/wiring.md for the
// "own segment vs. shared bus" note; update if this node lands on a
// differently-rated segment.
#define CAN_BITRATE 500000

// CANopen (CiA 301; iot PLAN_SIMULATION.md stage 6) - the node's objects and
// TPDOs: od.cpp, as node.yaml `canopen` names them. The node-ID (1..127) - one
// per node on the bus, the installation's (-D CANOPEN_NODE_ID=.. per board).
#ifndef CANOPEN_NODE_ID
#define CANOPEN_NODE_ID 20
#endif
// The heartbeat producer time (0x1017), ms - Rasbora's consumer time is 3x it.
#define CANOPEN_HEARTBEAT_MS 1000
// The identity (0x1018): no CiA vendor-ID assigned; the product code - the node
// type's ("WTN1"); the revision - the firmware's.
#define CANOPEN_VENDOR_ID 0x00000000UL
#define CANOPEN_PRODUCT_CODE 0x57544E31UL
#define FIRMWARE_REVISION 0x00020001UL  // 2.1 - the boot ID, the sample number; 2.0 - CANopen (1.x - the node's own frames 0x310 - 0x313)
// How many ADC readings make the boot ID (boot_id.cpp), ~20 us each.
#define BOOT_ID_ADC_READS 256

// ---------------------------------------------------------------------
// Timing.
// ---------------------------------------------------------------------

// AHT20/BMP280 datasheets: neither needs polling faster than ~1x/sec for
// a slow-changing ambient reading - same reasoning as control-node's own
// SENSOR_READ_INTERVAL_MS.
#define ENV_READ_INTERVAL_MS 2000

// Photoresistor has no conversion delay of its own (plain analogRead) -
// this interval just avoids flooding the bus with a fast-changing raw
// value nothing needs faster than this.
#define LIGHT_READ_INTERVAL_MS 1000

// ---------------------------------------------------------------------
// Sensor addresses.
// ---------------------------------------------------------------------

// AHT20 7-bit I2C address (fixed by the chip).
#define AHT_I2C_ADDRESS 0x38

// BMP280 7-bit I2C address - 0x76 (SDO low/floating, the common default)
// or 0x77 (SDO tied high) - check the specific breakout in hand, see
// ../../docs/wiring.md.
#define BMP280_I2C_ADDRESS 0x76
