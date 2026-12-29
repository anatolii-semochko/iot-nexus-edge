// The STM32F103 has no random generator and the board no battery for the backup
// registers; a counter in the flash would wear it. The noise in the lowest bits of
// the ADC (the chip's temperature sensor, its reference) is enough to tell one
// start from another - it is not a secret.
#include "boot_id.h"

#include <Arduino.h>

#include "config.h"

uint32_t bootIdMake() {
  uint32_t h = 2166136261UL;  // FNV-1a
  auto mix = [&h](uint32_t v) { h = (h ^ v) * 16777619UL; };
  for (uint16_t i = 0; i < BOOT_ID_ADC_READS; i++) {
    mix(analogRead(ATEMP));
    mix(analogRead(AVREF));
    mix(micros());
  }
  return h;
}
