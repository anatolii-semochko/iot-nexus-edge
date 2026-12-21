// "НОДА КОНТРОЛЮ" firmware entry point (AGENTS_TO_DO.md, 2026-08-09).
//
// This is the Raspberry Pi watchdog board's own program - everything in
// watchdog.cpp (launched flag, pulse-loss LED/buzzer escalation, forced-
// reset schedule) runs entirely independent of whether NexusEdge/the
// Raspberry Pi is alive, reachable, or even powered. That independence is
// the whole point of this board: it must keep signaling a failure even
// after the very software stack it's watching has crashed. CAN
// telemetry (heartbeat/env/mirror frames) is the "soft" side - useful
// when NexusEdge IS alive, never required for the watchdog logic itself
// to function correctly.
//

#include <Arduino.h>
#include <math.h>

#include "buzzer.h"
#include "can_bus.h"
#include "canopen.h"
#include "config.h"
#include "fan.h"
#include "leds.h"
#include "mute_button.h"
#include "od.h"
#include "power_monitor.h"
#include "reset_output.h"
#include "sensor.h"
#include "watchdog.h"

static unsigned long lastMirrorAt = 0;
static unsigned long lastPowerReadAt = 0;

static void onFrame(uint32_t id, const uint8_t *data, uint8_t len) { coReceive(id, data, len); }

static void readPower(uint8_t index) {
  PowerReading r;
  powerMonitorRead(index, &r);  // NaN values on a failed read
  odSetPower(index, r.volts, r.amps, r.watts);
}

void setup() {
  fanInit();  // first: the fan runs at 100 % from the very start
  resetOutputInit();
  ledsInit();
  buzzerInit();
  muteButtonInit();
  ledsStartupTest();
  sensorInit();  // starts I2C for the power monitors too
  powerMonitorInit();
  watchdogInit();
  canBusInit();
  odInit(CANOPEN_NODE_ID);  // the boot-up message
}

void loop() {
  unsigned long now = millis();

  // 1. The bus: Nexus Edge's pulse (an SDO write of 0x2010) and the fan command (0x2011).
  canBusPoll(onFrame);
  bool pulseReceived = odTakePulse();
  uint8_t fanPercent = 0;
  if (odTakeFanCommand(&fanPercent)) fanCommand(now, fanPercent);

  // 2. Debounced button read.
  muteButtonUpdate(now);

  // 3. Core autonomous state machine - see watchdog.h/.cpp. Everything
  // from here through step 4 keeps working with zero CAN traffic at all.
  watchdogUpdate(now, pulseReceived, muteButtonJustPressed());

  // 4. Drive physical outputs from the watchdog's current decision.
  ledsUpdate(now, watchdogLedState(), pulseReceived);
  buzzerUpdate(now, watchdogBuzzerStage(), watchdogIsMuted());
  resetOutputUpdate(now);
  fanUpdate(now, watchdogPulseOk());

  // 5. Enclosure sensor - on its own interval (sensorUpdate returns false most iterations).
  float temperatureC = 0.0f;
  float humidityPercent = 0.0f;
  bool hasHumidity = false;
  if (sensorUpdate(now, &temperatureC, &humidityPercent, &hasHumidity))
    odSetEnv(temperatureC, hasHumidity ? humidityPercent : NAN);

  // 6. The LED / buzzer / button / fan mirrors - read-only for Nexus Edge.
  if (now - lastMirrorAt >= MIRROR_TX_INTERVAL_MS) {
    lastMirrorAt = now;
    odSetMirrors(ledsGreenIsOn(), ledsYellowIsOn(), ledsRedIsOn(), buzzerIsSounding(), muteButtonIsPressed(),
                 fanDutyPercent(), fanFailsafe());
  }

  // 7. Power monitors: #1 (Pi 5 V) always (NaN if missing), #2 (CAN bus 24 V) only when fitted.
  if (now - lastPowerReadAt >= POWER_READ_INTERVAL_MS) {
    lastPowerReadAt = now;
    readPower(0);
    if (powerMonitorFitted(1)) readPower(1);
  }

  // 8. The uptime, then the heartbeat (CiA 301 - the node -> Nexus Edge direction) and the TPDOs due.
  odRefresh(now);
  coProcess(now);
}
