// INA226 power monitors (Raspberry Control Node): #1 on the Pi's 5 V rail,
// #2 (optional) on the CAN bus 24 V. Both on the I2C1 bus started by
// sensorInit(). A monitor that does not answer at start is skipped.
#pragma once

#include <stdint.h>

struct PowerReading {
  float volts;  // bus voltage (VBUS pin), V
  float amps;   // NaN when the shunt value is 0 (bridged shunt)
  float watts;  // NaN when the current is NaN
};

void powerMonitorInit();

// Fitted = answered with the TI manufacturer ID at start.
bool powerMonitorFitted(uint8_t index);  // 0 = #1, 1 = #2

// Reads one monitor; false if it is not fitted or the read failed (then
// `out` holds NaN values).
bool powerMonitorRead(uint8_t index, PowerReading *out);
