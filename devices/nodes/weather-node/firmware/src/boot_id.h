#pragma once

// This start's ID: another number after every start, so Rasbora tells a restart
// from a lost connection - the uptime alone can't (after a long absence it may be
// above the last one received).

#include <stdint.h>

// Call once, before the other ADC users.
uint32_t bootIdMake();
