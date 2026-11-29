// Fan PWM with failsafe (Raspberry Control Node) - double control: the
// speed comes from NexusEdge's Resource Monitor (CAN_ID_FAN_COMMAND), the
// node applies it and falls back to 100 % on its own (config.h, "Fan").
#pragma once

#include <stdint.h>

void fanInit();

// A fresh speed command (0-100 %) arrived from the Raspberry.
void fanCommand(unsigned long now, uint8_t percent);

// Call once per loop() iteration. `pulseOk` - the watchdog sees a live
// pulse (launched and not lost); false forces 100 %.
void fanUpdate(unsigned long now, bool pulseOk);

uint8_t fanDutyPercent();  // duty applied right now
bool fanFailsafe();        // true while the node overrides the command
