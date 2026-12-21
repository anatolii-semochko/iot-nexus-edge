# Control Node - wiring (text schematic)

> The node now lives on the Raspberry Control Board (`README.md`): its pinout
> there (fan PWM on PA8, INA226 ALERTs on PB5 / PB12, transistor drivers for
> the buzzer and the Pi reset) supersedes the bring-up wiring below.

STM32F103C8T6 ("Blue Pill") + WCMCU-230 (VP230 chip, a pin-compatible
SN65HVD230 clone) CAN transceiver, mounted in the same enclosure as the
Raspberry Pi it watches (AGENTS_TO_DO.md, 2026-08-09/11 "НОДА
КОНТРОЛЮ"). Simplified/text-format per the original request - not a
real schematic capture, just "which line/pin goes where". (Originally
speculated as an MCP2551 before real hardware was in hand - VP230 is
what actually got used; it is also a better fit here regardless, being
a native 3.3V part like the Blue Pill itself, not a 5V one.)

Firmware source: `../firmware/` (PlatformIO, STM32duino) - pin `#define`s
below match `../firmware/src/config.h` exactly; if either changes, update
both.

## Blue Pill pinout used

| Blue Pill pin | Function                          | Notes |
|----------------|-----------------------------------|-------|
| PA11           | CAN1 RX                           | fixed hardware pin, not configurable |
| PA12           | CAN1 TX                           | fixed hardware pin, not configurable |
| PB6            | I2C1 SCL (AHT10/AHT20)            | |
| PB7            | I2C1 SDA (AHT10/AHT20)            | |
| PB8            | 1-Wire data (DS18B20, bring-up only) | needs external ~4.7kOhm pull-up to 3.3V |
| PA0            | LED Green (pulse OK)               | through a current-limiting resistor (~330R for a typical 3mm/5mm LED at 3.3V logic) |
| PA1            | LED Yellow (booting / pulse missing) | same |
| PA2            | LED Red (pulse lost after launch)  | same |
| PA3            | Buzzer (passive) - PWM/tone output | TIM2_CH4-capable pin, needed for two-tone stage-3 alarm |
| PA4            | Mute Beeper button                 | internal pull-up enabled in firmware; button to GND |
| PA5            | Reset output (node's own side of the reset contact) | see "Reset line" below |
| 3.3V / GND     | power                              | this board's own supply is independent/continuous (UPS), per the user's own requirement - NOT shared with the Raspberry Pi's own 5V rail |

## CAN bus

```
                 +-------------------+
   enclosure     |  WCMCU-230/VP230  |
   CAN bus  <---> |   CAN transceiver | <--- PA11 (RX) / PA12 (TX)
   (shared with   |   (3.3V native)   |
   other nodes)   +-------------------+
```

The Blue Pill's own STM32F103 has a built-in CAN controller (bxCAN) but
**no transceiver on the board itself** - PA11/PA12 are logic-level
TX/RX only. The WCMCU-230 module (VP230 chip, in hand per
AGENTS_TO_DO.md 2026-08-11 - pin-compatible SN65HVD230 clone) converts
those to the bus's real differential CANH/CANL pair. Wiring:

| WCMCU-230 pin | Blue Pill pin | Notes |
|----------------|----------------|-------|
| `3V3`          | 3.3V           | a real 3.3V part - do not feed it 5V |
| `GND`          | GND            | |
| `TXD`          | PA12 (CAN1 TX) | |
| `RXD`          | PA11 (CAN1 RX) | |
| `CANH`/`CANL`  | enclosure CAN bus | shared differential pair with other nodes |
| `RS`/`S` (if broken out) | GND | forces normal/high-speed mode - most WCMCU-230 boards already tie this to GND on-board, nothing to wire if there's no such pin exposed |

A 120Ω termination resistor across CANH/CANL is only needed if this
node sits at a physical end of the bus - match whatever the enclosure's
existing CAN wiring already does.

CANopen (CiA 301) since firmware 2.0 (2026-12-21, iot PLAN_SIMULATION.md) -
the node-ID `CANOPEN_NODE_ID` (`../firmware/src/config.h`, 1 by default; one
per node on the bus); its object dictionary - `../node.yaml` `canopen` (the
firmware's `src/od.cpp`, checked against it by `firmware/test/host/run.sh`):

| COB-ID | Direction | What |
|---|---|---|
| 0x000 | Raspberry -> node | NMT: start, stop, pre-operational, reset (the boot-up again) |
| 0x700 + node-ID | node -> Raspberry | the boot-up at start, then the heartbeat (the NMT state) every 0x1017 ms (1000) - the node -> Nexus Edge liveness |
| 0x600 / 0x580 + node-ID | Raspberry <-> node | SDO (expedited): **0x2010 - Nexus Edge's pulse** (each write one pulse, the value unused - the watchdog runs on them), 0x2011 - the fan command (0-100 %), every other object read |
| 0x180 + node-ID | node -> Raspberry | TPDO1: the enclosure's temperature, humidity (REAL32; NaN - no humidity sensor), every 2 s |
| 0x280 + node-ID | node -> Raspberry | TPDO2: the mirrors - LEDs green / yellow / red, buzzer, Mute Beeper, fan duty (UNSIGNED8 %), fan failsafe - every 1 s |
| 0x380 + node-ID | node -> Raspberry | TPDO3: the Pi's 5 V rail - V, A (REAL32, INA226 #1), every 1 s |
| 0x480 + node-ID | node -> Raspberry | TPDO4: the Pi's 5 V rail - W, every 1 s |

The CAN bus 24 V (INA226 #2, if fitted) - objects 0x200C - 0x200E over SDO.
PDOs flow in the Operational state only - Nexus Edge's device-service (the
bus's NMT master) starts the node. The pulse stays the application's (the
control-node process writes it every second through the API and the
device-service - the whole chain alive, not only the service speaking
CANopen). The 1.x frames (0x300 - 0x30B) are gone.

## Enclosure sensor (temperature/humidity)

Target hardware - AHT10/AHT20 (I2C):

```
Blue Pill PB6 (SCL) ---- AHT20 SCL
Blue Pill PB7 (SDA) ---- AHT20 SDA
Blue Pill 3.3V      ---- AHT20 VCC
Blue Pill GND       ---- AHT20 GND
```

Most AHT10/AHT20 breakout modules already carry their own I2C pull-up
resistors - no external ones needed in the common case. I2C address is
fixed at `0x38` for both chips (`config.h`'s `AHT_I2C_ADDRESS`).

Bring-up stand-in - DS18B20 (1-Wire, temperature only, no humidity):

```
Blue Pill PB8  ---- DS18B20 DQ (data)
Blue Pill 3.3V ---- DS18B20 VDD
Blue Pill GND  ---- DS18B20 GND
                    + external ~4.7kOhm resistor between PB8 and 3.3V
                    (1-Wire bus pull-up - not optional, the bus won't
                    work without it)
```

Switching between the two is a firmware compile-time choice
(`config.h`'s `SENSOR_USE_AHT`), not a runtime auto-detect - see
`../firmware/src/sensor.cpp`.

## LEDs, buzzer, Mute Beeper button

All four are simple GPIO-level connections to the panel-mounted
components (per the original request: "роз'єми для індикаторів і кнопки,
які встановлені на панелі корпусу" - the LEDs/buzzer/button live on the
enclosure's front panel, wired back to this board via header connectors,
not soldered directly to it):

```
PA0 --[330R]-- LED Green anode  -- LED cathode -- GND
PA1 --[330R]-- LED Yellow anode -- LED cathode -- GND
PA2 --[330R]-- LED Red anode    -- LED cathode -- GND
PA3 ---------- Passive buzzer +  -- buzzer - -- GND
PA4 ---------- Mute Beeper button -- other button leg -- GND
               (no external pull-up needed - INPUT_PULLUP in firmware)
```

Passive buzzer, not active - firmware drives it via PWM/`tone()` (needed
for the two-tone continuous alarm at stage 3, which an active buzzer
- fixed single tone, on/off only - couldn't produce).

## Reset line

```
                    mechanical enable switch
                    (operator-installed, NOT      Raspberry Pi's own
                    sensed by firmware)            reset header/pins
PA5 (this board) ----[switch, open by default]---- RaspberryResetContact
   "CurrentNodeResetContact"
```

Firmware always attempts its 3-stage reset pulse schedule (5/15/30
minutes after pulse loss, `config.h`'s `RESET_ATTEMPT_*_MS`) regardless
of this switch's position - the switch is a pure hardware gate the
operator installs and controls physically; this firmware never reads its
state (confirmed with the user, AGENTS_TO_DO.md 2026-08-09: "Прошивка
завжди намагається reset, стан перемикача не сенсимо"). Leave the switch
open (disconnected) to disable auto-reset entirely without touching
firmware at all.

## Power

This board's own 3.3V/GND supply is independent and continuous (UPS-
backed), explicitly NOT sharing a rail with the Raspberry Pi
(AGENTS_TO_DO.md, 2026-08-09: "я організую безперервне живлення плати
самостійно") - so a Raspberry Pi power loss is itself just another form
of "pulse missing" this board correctly detects and escalates on, rather
than also taking this board down with it.
