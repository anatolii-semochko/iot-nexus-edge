#include "fan.h"
#include "config.h"

#include <Arduino.h>

static const uint32_t PWM_RESOLUTION_BITS = 8;
static const uint32_t PWM_MAX = (1u << PWM_RESOLUTION_BITS) - 1;

static bool hasCommand = false;
static uint8_t commandedPercent = 0;
static unsigned long lastCommandAt = 0;

static uint8_t appliedPercent = 0xFF;  // physical duty; nothing written yet
static uint8_t lastTarget = 100;
static bool failsafe = true;
static unsigned long kickstartEndAt = 0;
static bool kickstarting = false;

static void writeDuty(uint8_t percent) {
  if (percent == appliedPercent) return;
  appliedPercent = percent;
  analogWrite(PIN_FAN_PWM, (uint32_t)percent * PWM_MAX / 100);
}

void fanInit() {
  analogWriteResolution(PWM_RESOLUTION_BITS);
  analogWriteFrequency(FAN_PWM_FREQ_HZ);
  writeDuty(100);
}

void fanCommand(unsigned long now, uint8_t percent) {
  commandedPercent = percent > 100 ? 100 : percent;
  lastCommandAt = now;
  hasCommand = true;
}

void fanUpdate(unsigned long now, bool pulseOk) {
  bool commandFresh = hasCommand && (now - lastCommandAt) < FAN_COMMAND_TIMEOUT_MS;
  failsafe = !pulseOk || !commandFresh;

  uint8_t target = failsafe ? 100 : commandedPercent;
  if (target > 0 && target < FAN_MIN_DUTY_PERCENT) target = FAN_MIN_DUTY_PERCENT;

  // From a stop to a low duty: full power first so the motor surely starts.
  if (lastTarget == 0 && target > 0 && target < 100) {
    kickstarting = true;
    kickstartEndAt = now + FAN_KICKSTART_MS;
  }
  lastTarget = target;
  if (kickstarting && (target == 0 || (long)(now - kickstartEndAt) >= 0)) kickstarting = false;

  writeDuty(kickstarting ? 100 : target);
}

uint8_t fanDutyPercent() { return appliedPercent; }
bool fanFailsafe() { return failsafe; }
