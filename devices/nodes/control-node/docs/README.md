# Control Node - Raspberry Control Board

STM32 node mounted in the same enclosure as the Raspberry Pi running
NexusEdge, on the enclosure's own CAN bus. It has two independent jobs:
watch NexusEdge's own health (autonomously, entirely in firmware), and
be watched by NexusEdge in turn (through the platform's normal
Heartbeating Control). It also reports enclosure temperature/humidity.

The node lives on the **Raspberry Control Board** - one carrier PCB for the
whole control unit: the Raspberry Pi 4, this node (the "Raspberry Control
Node"), the Pi's own CAN interface, 24 V power for the Pi and the CAN nodes
with power monitoring on both, the status LEDs, the buzzer and the operator
controls. Every part sits in a socket or is optional, so the same board
builds a full unit or a trimmed one (see "Universal board" below).

![Raspberry Control Board, assembled](images/rcb-iso.webp)

## The board at a glance

| Block | Parts | Job |
|---|---|---|
| Raspberry Pi 4 | on 6 mm standoffs, heatsink with a 35 mm PWM fan; GPIO through the GPIO bridge board | runs NexusEdge |
| Raspberry Control Node | Blue Pill (STM32F103C8) in sockets + WCMCU-230 CAN transceiver + AHT20 | watches the Pi and NexusEdge, drives the LEDs / buzzer / reset / fan, measures the enclosure climate and the power |
| Pi CAN interface | MCP2515 (SPI, DIP-18 in a socket, 8 MHz) + WCMCU-230 | the Pi's `can0` on the same bus |
| Power | 24 V input, fuses, reverse-polarity diode, TVS, XY-3606 step-down to 5.2 V | the Pi, the node, the fan, the buzzer |
| Power monitoring | INA226 #1 on the Pi's 5 V rail, INA226 #2 on the CAN bus 24 V | voltage, current, power of both |
| CAN bus connector | PE / +24 V / 0 V / CAN H / CAN L, 120 ohm termination on a jumper | the bus, with or without power for the nodes on it |
| Operator I/O | 3 status LEDs, passive buzzer, Mute button, BUZZER OFF and AUTO RESET OFF switches; all of them doubled on an external 2x6 header | the enclosure's front panel |

Size 100 x 185 mm, 2 layers, 5 M3 mounting holes (plated, on PE).

| Top, assembled | Top, bare | Bottom, bare |
|---|---|---|
| ![Top, assembled](images/rcb-top.webp) | ![Top, bare](images/rcb-bare-top.webp) | ![Bottom, bare](images/rcb-bare-bottom.webp) |

![Raspberry Control Board from the connector side](images/rcb-iso-right.webp)

Schematic: [Raspberry Control Board (PDF)](images/rcb-schematic.pdf),
[GPIO bridge (PDF)](images/rcb-bridge-schematic.pdf).

Design files (rev 0.4, KiCad 9, Apache-2.0): [the PCB package](../pcb/README.md) - the KiCad projects of both
boards, Gerbers and drill files ready for a fab, the BOM and the positions. The wiring of the modules:
[wiring.md](wiring.md); the firmware: [firmware/README.md](../firmware/README.md).

![Schematic](images/rcb-schematic.webp)

### GPIO bridge board

A small board (50.8 x 18.4 mm, no wider than the GPIO header - the
heatsink's lugs sit right at its ends) joins the Pi's 40-pin header to the
carrier: a 2x20 socket on the Pi's header, long pins into the carrier's
socket J2, all 40 lines straight through (pin n to pin n). The Pi takes its
5 V through GPIO pins 2 / 4 from the carrier (a +5V pour on the bridge) and
gives the carrier SPI0 (MCP2515), GPIO25 (the MCP2515 interrupt) and 3.3 V
for its CAN side.

| Top | Bottom | With the headers |
|---|---|---|
| ![Bridge, top](images/bridge-top.webp) | ![Bridge, bottom](images/bridge-bottom.webp) | ![Bridge with headers](images/bridge-iso.webp) |

## Built-in control systems

Status: **works** - in the current firmware / platform; **planned** - the
hardware is on the board, the firmware / process part is designed (CAN IDs
below) and not written yet.

| # | What is watched | Who watches, how | What happens | Status |
|---|---|---|---|---|
| 1 | NexusEdge itself (the control system) | the node: a **pulse** frame from the orchestrator every second (CAN 0x300) | pulse lost for 2 s - yellow / red LEDs, buzzer escalation after 1 / 2 / 3 min, Pi reset attempts after 5 / 15 / 30 min | works |
| 2 | The node (firmware and its CAN link) | NexusEdge: the node's **heartbeat** counter (CAN 0x301) through Heartbeating Control | a stale heartbeat raises a warning, then an error (WEM) in NexusEdge | works |
| 3 | The Raspberry Pi (hangs, crashes) | the node, as a **hardware watchdog** of the Pi: an S8050 on the Pi's RUN line | up to 3 reset pulses per outage, then gives up (a hardware fault); the AUTO RESET OFF switch cuts the line | works |
| 4 | Every other node on the bus | NexusEdge: Heartbeating Control over each node's heartbeat | a silent node turns stale - warning / error, same as the control node | works |
| 5 | Enclosure temperature and humidity | the node: AHT20 (I2C), every second over CAN (0x302); thresholds in NexusEdge | warning / error when out of range (both directions: too hot / cold, too humid / dry) | works |
| 6 | The Pi host: CPU, RAM, disk, SoC temperature | NexusEdge: Resource Monitor process | warning / error by thresholds | works |
| 7 | Pi cooling - **double fan control** | the Resource Monitor process (SoC temperature -> fan curve) commands the speed (CAN 0x308); the node drives the fan's PWM (PA8) and reports the real duty (0x309) | the node switches the fan to **100 %** by itself when the pulse is lost or speed commands stop (the process is off / NexusEdge hangs) - active cooling without a living control system | firmware - works; Resource Monitor output - planned |
| 8 | Cooling with the node itself down | hardware: the fan's own pull-up on its PWM input | while the Blue Pill is in reset, flashing or unpowered, its PA8 floats and the fan runs at full speed - the node can never stop the fan by failing | works (hardware) |
| 9 | The Pi's 5 V supply | the node: INA226 #1 (voltage, current, power) | readings to NexusEdge (0x306 / 0x307), INA226 ALERT on PB5 | firmware - works; NexusEdge devices - planned |
| 10 | The CAN bus 24 V supply (power for the nodes) | the node: INA226 #2, bidirectional (works when the board feeds the bus or is fed from it) | readings to NexusEdge (0x30A / 0x30B), ALERT on PB12 | firmware - works; NexusEdge devices - planned |
| 11 | Signalling to people | the node: green / yellow / red LEDs and the passive buzzer, each LED also on the external header with its own 330R | follows 1-3; Mute silences the buzzer for the current outage; BUZZER OFF cuts the buzzer's power; a 2 s LED test at start-up | works |
| 12 | Supply faults | hardware: three fuse sockets (input, bus, 5 V), reverse-polarity Schottky, 36 V TVS, PE bond options | a fault blows its own fuse only: a short on the bus leaves the Pi running | works (hardware) |

### Cross control: node <-> Raspberry

The node and the Raspberry Pi watch each other, through two independent
channels on the same CAN bus:

```
   Raspberry Pi (NexusEdge)                       Raspberry Control Node (STM32)
   ------------------------                       ------------------------------
   orchestrator tick, 1/s   -- pulse  0x300 -->   pulse watchdog (firmware)
                                                    LEDs, buzzer, fan 100 %,
                                                    Pi reset (RUN line) on loss
   Heartbeating Control     <-- heartbeat 0x301 --  free-running counter, 1/s
     stale node -> WEM warning / error
   Resource Monitor         -- fan speed  0x308 -->  fan PWM (PA8), 100 % failsafe
                            <-- duty, failsafe 0x309
   process pages            <-- climate, power, LED / buzzer / button mirrors
```

- **NexusEdge down, node alive**: the node notices within 2 s, signals,
  cools the Pi at full speed and, if the switch allows, resets the Pi.
- **Node down, NexusEdge alive**: Heartbeating Control marks the node stale
  and raises the alarm in NexusEdge; the fan keeps cooling by its own
  pull-up.
- **Both alive, the link broken** (bus fault): both sides see it - the node
  as a lost pulse, NexusEdge as a stale heartbeat.
- One direction failing says nothing about the other: each keeps its own
  clock.

## Power

```
J1 POWER  +24V -> F1 (T4A) -> D1 SB560 -> +24V rail -> TVS P6KE36A, 100 uF, 1 uF
            +24V -> XY-3606 (5.2 V) -> F3 (T4A) -> INA226 #1 shunt -> +5V
                    (Pi via GPIO 2 / 4, node, fan, buzzer; 470 uF + 100 nF)
            +24V -> F2 (T2A) -> INA226 #2 shunt -> J3 CAN BUS +24V (the nodes)
J1 / J3   0V straight through
```

- **Pass-through bus power**: the 24 V for the CAN nodes leaves through the
  bus connector, measured by INA226 #2. Fed from the bus instead (J1 empty),
  power flows backwards through INA226 #2 (negative current) and F2; D1
  keeps J1 dead.
- **Fuses**: TR5 sockets - a TR5 fuse, a radial PTC (5.08 mm) or a wire
  link, chosen per installation.
- **PE**: the PE pins of J1 / J3 and all 5 mounting holes (plated). Metal
  standoffs bond the enclosure to PE. PE meets GND only through optional
  parts: 1 Mohm + 10 nF / 2 kV (RC bond - noise to the enclosure without a
  DC ground loop) and / or the JP2 jumper (hard bond, when 0 V is not earthed
  elsewhere). Nothing fitted - PE stays isolated (plastic enclosure). The
  Pi's own holes stay unplated: the Pi's GND never touches PE.
- **INA226 shunts**: the modules come with R100 (0.1 ohm, 0.8 A max) -
  swap for R010 / R020. The firmware's shunt value is a constant
  (default R010).

## Connectors and controls

Right edge, top to bottom (the outer faces on one line):

| Ref | Type | Pins / positions |
|---|---|---|
| J1 POWER | screw 5.08 mm, 3 poles | PE, +24V, 0V |
| J3 CAN BUS | screw 5.08 mm, 5 poles | PE, +24V (bus power), 0V, CAN H, CAN L |
| J7 EXT | pin header 2x6 | RST (Pi RUN), MUTE, LED G, LED Y, LED R, BUZZER - signal (outer row) + GND / return (inner row) |
| SW3 BUZZER OFF | slide switch | ON towards the board, OFF at the edge |
| SW2 AUTO RESET OFF | slide switch | same |
| SW1 MUTE | push button 6 x 6 | |

Inside: J5 Pi RUN (to the Pi's RUN pads), J4 fan (5V, GND, PWM),
JP1 120 ohm termination (fitted on a bus end only).

## Universal board

The board builds different units from the same PCB - leave out what is not
needed:

- shorter screw blocks in the lower positions: J1 2-pole = +24V / 0V
  without PE; J3 3-pole = 0V / H / L (a bus without power);
- a Raspberry Pi without the node (no Blue Pill / node modules), or the node
  without the Pi's CAN (no MCP2515);
- no external 24 V (no XY-3606): the Pi's own USB-C supply feeds the board's
  5 V through the GPIO header;
- any fuse a wire link, the PE bond parts in or out.

## Node pinout (Blue Pill)

| Pin | Function | Notes |
|---|---|---|
| PA0 / PA1 / PA2 | LED green / yellow / red | on-board + external LED, own 330R each |
| PA3 | buzzer, `tone()` | S8050 + 1N4148, from 5 V through BUZZER OFF |
| PA4 | Mute button | to GND, internal pull-up |
| PA5 | Pi reset | S8050 on the Pi's RUN line through AUTO RESET OFF; 1k + 10k base resistors |
| PA8 | fan PWM (TIM1_CH1) | straight to the fan's control wire |
| PA11 / PA12 | CAN RX / TX | WCMCU-230 |
| PB5 | INA226 #1 ALERT | |
| PB6 / PB7 | I2C1 SCL / SDA | AHT20 (0x38), INA226 #1 (0x40), INA226 #2 (0x41 - A0 bridged on the module) |
| PB12 | INA226 #2 ALERT | |
| PA9 / PA10 | USART1 | free, on the sockets, for debugging |
| PA13 / PA14 | SWD | ST-Link on the Blue Pill's own right-angle header |

CAN IDs (block 0x300-0x30F), all little-endian:

| ID | Direction | Payload |
|---|---|---|
| 0x300-0x305 | | pulse, heartbeat, environment, LEDs, buzzer, button - see `docs/wiring.md` |
| 0x306 | node -> Pi | INA226 #1 (Pi 5 V): voltage Float32 @0 (V), current Float32 @4 (A) |
| 0x307 | node -> Pi | INA226 #1: power Float32 @0 (W) |
| 0x308 | Pi -> node | fan speed Uint32 @0, 0-100 % |
| 0x309 | node -> Pi | applied fan duty Uint32 @0 (%), failsafe Bool @4 |
| 0x30A | node -> Pi | INA226 #2 (CAN bus 24 V), as 0x306 - only when fitted |
| 0x30B | node -> Pi | INA226 #2: power Float32 @0 (W) - only when fitted |

Current and power are NaN while the shunt value is 0 in `config.h`
(bridged shunt).

## NexusEdge devices (9 total)

| Device | What it is | Notes |
|---|---|---|
| LED Green / Yellow / Red | status LEDs | read-only mirrors - NexusEdge never drives them, only displays their firmware-decided state |
| Buzzer | passive buzzer | read-only mirror of "currently sounding" |
| Mute Beeper | momentary button | read-only mirror of "currently held" |
| Temperature | AHT10/AHT20 (I2C), or a DS18B20 (1-Wire) stand-in during early bring-up | DS18B20 has no humidity output |
| Humidity | AHT10/AHT20 only | absent entirely on a DS18B20-only instance |
| Pulse | writable Bool | written `true` every orchestrator tick |
| Heartbeat | free-running counter | incremented once/sec by firmware |

All LED/buzzer/reset escalation logic below runs 100% in firmware,
independent of NexusEdge - the whole point is it keeps signaling even
after NexusEdge itself has crashed. NexusEdge only ever reads these
back for display, it never commands them.

## Two independent heartbeat directions

- **Pulse** (NexusEdge -> node) confirms the control system itself is
  alive. Losing it drives the node's own autonomous escalation below.
- **Heartbeat** (node -> NexusEdge) confirms the node's own firmware/CAN
  link is alive, monitored the same way as any other node - Heartbeating
  Control watching this Device for staleness.

These are deliberately independent of each other - one direction
failing says nothing about the other.

## Autonomous escalation (firmware-only, not configurable from NexusEdge)

Once Pulse has arrived at least once ("launched"), the firmware tracks
time since the last Pulse:

- **< 2 seconds** - Green LED (pulses on for 100ms once/sec). Buzzer
  silent.
- **>= 2 seconds (Pulse lost)** - LED switches to alternating
  yellow/red. Buzzer escalates in stages, each timed from when Pulse
  was first lost:
  - **>= 1 minute** - short beep, 200ms on every 2 seconds.
  - **>= 2 minutes** - longer beep, 800ms on every second.
  - **>= 3 minutes** - continuous alarm, alternating between two tones
    with no silent gap.
- **Before the very first Pulse ever arrives (booting)** - Yellow LED
  blinks, buzzer stays silent, nothing else active yet.

Any real Pulse arriving resets everything back to normal in one step -
LED, buzzer stage, and the reset-attempt counter below all clear
together.

## Mute Beeper button

Silences the buzzer immediately, for the current outage only - it has
no effect on the LED state or on the reset schedule below. A fresh
Pulse loss afterward starts the buzzer escalation over from silent
again.

## Reset line

Independently of the buzzer schedule above, firmware attempts to reset
the Raspberry Pi up to three times: 5, 15, and 30 minutes after Pulse
was lost (each threshold measured from the same "Pulse lost" moment,
not from the previous attempt). After the third attempt it gives up
permanently for that outage - only a fresh Pulse resets the counter.

A separate, operator-installed mechanical switch gates whether the
reset line is actually wired through to the Pi's reset pins; firmware
never senses that switch's position and always runs its own schedule
regardless of it. To disable auto-reset entirely, leave that switch
open - don't rely on firmware to skip it.

## Configuring it (process detail, Processes page)

The `control-node` process's expandable row shows Temperature (and
Humidity, only when this instance actually has a humidity sensor
configured) as a live reading, each with four editable thresholds:
**Warning Min**, **Warning Max**, **Error Min**, **Error Max**. Both
directions matter here, unlike a plain CPU/RAM ceiling check - too cold
or too dry is as real a problem for an enclosure as too hot or too
humid. Any bound left unset simply isn't enforced on that side.

## Known limitations

- Firmware has been written but not yet build/flash-tested against
  real hardware.
- Stays `backend: virtual` until wired to a real CAN transceiver on the
  enclosure bus.
- A DS18B20-only bring-up instance has no humidity reading at all - the
  Humidity row simply doesn't appear for it.
- The reset-enable switch's position is a pure hardware gate - NexusEdge
  has no visibility into whether it's open or closed.
- The Raspberry Control Board (rev 0.4) is designed, not manufactured yet;
  the node runs on a hand-wired prototype of the same circuit.
- Fan control, power monitoring (INA226), the LED start-up test and CAN IDs
  0x306-0x30B are in the firmware (2026-11-28); NexusEdge does not read the
  new IDs yet (devices, Resource Monitor fan output - planned).
- The XY-3606 size and terminal positions come from the seller photo
  (+-1 mm) - to check on the real module before ordering the PCB.

## References

- [Raspberry Pi 4 - GPIO, power](https://www.raspberrypi.com/documentation/computers/raspberry-pi.html)
- [STM32F103C8 (ST)](https://www.st.com/en/microcontrollers-microprocessors/stm32f103c8.html)
- [MCP2515 CAN controller (Microchip)](https://www.microchip.com/en-us/product/mcp2515)
- [SN65HVD230 CAN transceiver (TI)](https://www.ti.com/product/SN65HVD230) - the WCMCU-230's VP230 is its clone
- [INA226 power monitor (TI)](https://www.ti.com/product/INA226)
