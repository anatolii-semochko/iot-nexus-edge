// Enclosure temperature/humidity sensor - AHT20 (I2C, temperature +
// humidity). sensorInit() also starts the I2C bus (Wire) shared with the
// INA226 power monitors - call it before powerMonitorInit().
#pragma once

void sensorInit();

// Non-blocking - returns true only on iterations where a fresh reading
// was actually taken (see SENSOR_READ_INTERVAL_MS); callers should keep
// using the last values otherwise, same "call every loop(), acts only
// sometimes" shape as the other *Update() functions in this firmware.
bool sensorUpdate(unsigned long now, float *outTemperatureC, float *outHumidityPercent, bool *outHasHumidity);
