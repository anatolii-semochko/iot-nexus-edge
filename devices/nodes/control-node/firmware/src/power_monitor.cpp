#include "power_monitor.h"
#include "config.h"

#include <Arduino.h>
#include <Wire.h>
#include <math.h>

static const uint8_t REG_CONFIG = 0x00;
static const uint8_t REG_SHUNT_VOLTAGE = 0x01;  // signed, LSB 2.5 uV
static const uint8_t REG_BUS_VOLTAGE = 0x02;    // LSB 1.25 mV
static const uint8_t REG_MANUFACTURER_ID = 0xFE;
static const uint16_t TI_MANUFACTURER_ID = 0x5449;  // "TI"

static const uint8_t ADDRESSES[2] = {INA226_1_I2C_ADDRESS, INA226_2_I2C_ADDRESS};
static const uint16_t SHUNT_MOHM[2] = {INA226_1_SHUNT_MOHM, INA226_2_SHUNT_MOHM};
static bool fitted[2] = {false, false};

static bool writeRegister(uint8_t address, uint8_t reg, uint16_t value) {
  Wire.beginTransmission(address);
  Wire.write(reg);
  Wire.write((uint8_t)(value >> 8));
  Wire.write((uint8_t)(value & 0xFF));
  return Wire.endTransmission() == 0;
}

static bool readRegister(uint8_t address, uint8_t reg, uint16_t *value) {
  Wire.beginTransmission(address);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(address, (uint8_t)2) != 2) return false;
  uint16_t hi = Wire.read();
  uint16_t lo = Wire.read();
  *value = (uint16_t)((hi << 8) | lo);
  return true;
}

void powerMonitorInit() {
  for (uint8_t i = 0; i < 2; i++) {
    uint16_t id = 0;
    fitted[i] = readRegister(ADDRESSES[i], REG_MANUFACTURER_ID, &id) && id == TI_MANUFACTURER_ID &&
                writeRegister(ADDRESSES[i], REG_CONFIG, INA226_CONFIG);
  }
}

bool powerMonitorFitted(uint8_t index) { return index < 2 && fitted[index]; }

bool powerMonitorRead(uint8_t index, PowerReading *out) {
  out->volts = NAN;
  out->amps = NAN;
  out->watts = NAN;
  if (!powerMonitorFitted(index)) return false;

  uint16_t busRaw = 0;
  uint16_t shuntRaw = 0;
  if (!readRegister(ADDRESSES[index], REG_BUS_VOLTAGE, &busRaw)) return false;
  if (!readRegister(ADDRESSES[index], REG_SHUNT_VOLTAGE, &shuntRaw)) return false;

  out->volts = busRaw * 0.00125f;
  if (SHUNT_MOHM[index] > 0) {
    float shuntVolts = (int16_t)shuntRaw * 0.0000025f;
    out->amps = shuntVolts / (SHUNT_MOHM[index] / 1000.0f);
    out->watts = out->volts * out->amps;
  }
  return true;
}
