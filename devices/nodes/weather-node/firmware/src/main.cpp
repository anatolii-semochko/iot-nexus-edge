// "weather-node" firmware entry point (Node Weather Control.txt,
// AGENTS_TO_DO.md 2026-08-23).
//
// Pure sensor station - a CANopen node since firmware 2.0 (CiA 301; iot
// PLAN_SIMULATION.md): its heartbeat (0x700 + node-ID) is its liveness, its
// readings go out in TPDO1 / TPDO2 (od.cpp - node.yaml `canopen`); Rasbora's
// device-service is the bus's NMT master and starts it.
//
// UNTESTED against real hardware as of writing - see config.h's own
// header note and ../README.md before flashing.

#include <Arduino.h>

#include "boot_id.h"
#include "can_bus.h"
#include "canopen.h"
#include "config.h"
#include "env_sensor.h"
#include "light_sensor.h"
#include "od.h"
#include "pressure_sensor.h"

static void onFrame(uint32_t id, const uint8_t *data, uint8_t len) { coReceive(id, data, len); }

void setup() {
  const uint32_t bootId = bootIdMake();  // first - its noise from the bare ADC
  envSensorInit();
  pressureSensorInit();
  lightSensorInit();
  canBusInit();
  odInit(CANOPEN_NODE_ID, bootId);  // the boot-up message
}

void loop() {
  unsigned long now = millis();
  canBusPoll(onFrame);

  // the AHT20 - temperature + humidity
  float temperatureC = 0.0f;
  float humidityPercent = 0.0f;
  if (envSensorUpdate(now, &temperatureC, &humidityPercent)) odSetEnv(temperatureC, humidityPercent);

  // the BMP280 - pressure only (its own temperature output is unused, see
  // pressure_sensor.cpp's own header comment)
  float pressureHpa = 0.0f;
  if (pressureSensorUpdate(now, &pressureHpa)) odSetPressure(pressureHpa);

  // the photoresistor - the raw light level; weather-control derives the
  // categorical light-level Device from it platform-side
  uint16_t rawLight = 0;
  if (lightSensorUpdate(now, &rawLight)) odSetLight(rawLight);

  // the uptime, then the heartbeat and the TPDOs due
  odRefresh(now);
  coProcess(now);
}
