#include "sensor.h"
#include "config.h"

#include <Arduino.h>
#include <math.h>

// AHT20 protocol (AHT10 is register-compatible except for its own init
// command byte, noted below) - Wire (I2C) only, no extra library: the
// protocol is a handful of fixed command bytes, not worth a dependency
// for. Wire.begin() here also serves the INA226 monitors (power_monitor.cpp).
#include <Wire.h>

static bool ahtCalibrated = false;
static unsigned long lastReadAt = 0;

static bool ahtReadStatus(uint8_t *status) {
  if (Wire.requestFrom(AHT_I2C_ADDRESS, 1) != 1) return false;
  *status = Wire.read();
  return true;
}

static bool wireStarted = false;

void sensorInit() {
  if (!wireStarted) {
    Wire.begin();
    wireStarted = true;
  }
  delay(40);  // AHT20 datasheet: >=40ms after power-up before first command

  uint8_t status = 0;
  if (!ahtReadStatus(&status)) {
    ahtCalibrated = false;  // no AHT20 on the bus
    return;
  }
  if ((status & 0x08) == 0) {
    // Not calibrated yet - send the init/calibrate command. 0xBE is the
    // AHT20 command; AHT10 uses 0xE1 with the same two parameter bytes -
    // change this one byte if building for an AHT10 instead.
    Wire.beginTransmission(AHT_I2C_ADDRESS);
    Wire.write(0xBE);
    Wire.write(0x08);
    Wire.write(0x00);
    Wire.endTransmission();
    delay(10);
  }
  ahtCalibrated = true;
}

// A missing / silent AHT20 is reported as NaN (not skipped): EdgeX keeps
// the latest CAN frame with no expiry, so silence would leave the last
// real reading on show forever.
bool sensorUpdate(unsigned long now, float *outTemperatureC, float *outHumidityPercent, bool *outHasHumidity) {
  *outHasHumidity = true;

  if (now - lastReadAt < SENSOR_READ_INTERVAL_MS) return false;
  lastReadAt = now;

  *outTemperatureC = NAN;
  *outHumidityPercent = NAN;

  Wire.beginTransmission(AHT_I2C_ADDRESS);
  Wire.write(0xAC);
  Wire.write(0x33);
  Wire.write(0x00);
  if (Wire.endTransmission() != 0) {
    ahtCalibrated = false;  // gone (or never there) - re-init when it answers again
    return true;
  }
  if (!ahtCalibrated) {
    sensorInit();
    return true;  // first reading on the next interval
  }
  delay(80);  // datasheet: measurement takes up to ~80ms

  if (Wire.requestFrom(AHT_I2C_ADDRESS, 6) != 6) return true;
  uint8_t data[6];
  for (uint8_t i = 0; i < 6; i++) data[i] = Wire.read();

  if (data[0] & 0x80) return false;  // still busy - keep the previous values, try next cycle

  uint32_t humidityRaw = ((uint32_t)data[1] << 12) | ((uint32_t)data[2] << 4) | (data[3] >> 4);
  uint32_t tempRaw = (((uint32_t)data[3] & 0x0F) << 16) | ((uint32_t)data[4] << 8) | data[5];

  *outHumidityPercent = (float)humidityRaw / 1048576.0f * 100.0f;    // / 2^20
  *outTemperatureC = (float)tempRaw / 1048576.0f * 200.0f - 50.0f;   // / 2^20
  return true;
}
