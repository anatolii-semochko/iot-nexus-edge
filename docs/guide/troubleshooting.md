---
title: "Errors and fixes"
description: "What each message of Rasbora means and what to do: the start, the sign-in, Modbus, CANopen and MQTT, commands, the AI assistant."
order: 10
---

Rasbora has no error numbers of its own: a message says in words what happened. The numbers you do meet, such as
`SDO abort 0x06020000`, belong to the protocols, and they are explained here too. Copy a part of your message into the
browser's page search.

## Where to look first

- **It does not start** - `make ps` shows which service is not running, `make logs` - why.
- **A device is silent** - [Communication](../platform/devices/communication/) -> **Buses**: each line's last error and
  its time; **Frames**: what exactly was asked and answered.
- **A command had no effect** - [Logs](../platform/logs/logs/): who sent it, when, and what became of it.

How a warning is raised, who hears of it and when it goes, with a diagram:
[An alarm's life](https://rasbora.org/engineers/data-flow/#alarm).

## The start

| Message | What it means and what to do |
|---|---|
| `Port 8080 is taken by another program` | The message names the setting. Put another number there in `.env`, for example `UI_PORT=8090`, and run `make up-all` again |
| `Not ready after 180 seconds` | `make ps` shows which service is not running, `make logs` - why. On a slow computer the first start may simply take longer: open the page a minute later |
| `Cannot connect to the Docker daemon` | Docker is installed but not running: `sudo systemctl start docker` |
| `permission denied`, `docker.sock` | Your user may not use Docker yet: `sudo usermod -aG docker $USER`, then sign out and in again |
| `docker: 'compose' is not a docker command` | The Compose v2 plugin is missing: [how to install it](https://docs.docker.com/compose/install/) |
| `no space left on device` | The disk is full; `docker system df` shows what Docker holds |
| `SERVICE_API_TOKEN is empty` | The services know each other by this key. Put a long random string there in `.env`: the output of `openssl rand -hex 32` |
| `Missing required environment variable: …` | Your `.env` is older than the core. Copy the named line from `.env.example` into `.env` and start again |

## Signing in and rights

| Message | What it means and what to do |
|---|---|
| 502 | The API is still starting: wait a few seconds. If it stays, `make logs` names the reason |
| `invalid username or password` | The first sign-in is `admin` with `ADMIN_DEFAULT_PASSWORD` from `.env`. The message is the same for a switched-off account - by design, so that nobody can find out which accounts exist |
| `too many sign-in attempts - try again later` | Five wrong passwords in 15 minutes: wait and try again. The limits are `LOGIN_MAX_FAILURES` and `LOGIN_WINDOW_MINUTES` in `.env` |
| `the session is over - sign in again` | The session was ended. Sign in again; nothing is lost on the server |
| `forbidden` | Your role does not allow this action. Whoever manages the users can extend it: [access](../platform/configuration/users/) |
| `sign in to change this` | A guest only looks. Sign in with an account of your own to change something |
| `The browser translated the page and the interface lost its place` | Turn the browser's translation off for this site and choose the language in the interface's header |

## Modbus

The text stands in Communication -> Buses, in the frame monitor and in the device-service's log. An exception is good news: the device is alive and has answered.

| Message | What it means and what to do |
|---|---|
| `request timed out` | Nobody answered. On RS-485: the device's address, the speed and the parity, then A and B swapped, then the terminators. On TCP: the address, port 502, the firewall. A slow device needs a longer timeout in the bus's settings |
| `bad crc`, `short frame` | Something was heard, but damaged: usually another speed or parity, two devices with one address, or a line without terminators |
| `illegal function` (01) | The device does not have this kind of request. Often a holding register is really an input one, or the other way round |
| `illegal data address` (02) | There is no such register. Compare with the maker's table: many of them count from 1, the protocol counts from 0, so try one less |
| `illegal data value` (03) | The device refuses the value or the number of registers in one request. Check the range and the scale |
| `server device failure` (04) | The device reports a fault of its own: look at its display and its manual |
| `server device busy` (06) | It is busy with something long. A pause between requests in the bus's settings helps |
| `gateway target device failed to respond` (0B), `gateway path unavailable` (0A) | The Ethernet converter answered, the device behind it did not. Check the RS-485 side: the address, the speed, the wires |
| `the input table is read-only` | Input registers and discrete inputs cannot be written, in any device. For a command, find the holding register or the coil |
| `open: … no such file or directory` | The serial port is not visible to the service. `ls /dev/ttyUSB*` on the computer shows its name; the same port has to be passed to the `device-service` container (`devices:` in your compose file) |

## CAN and CANopen

| Message | What it means and what to do |
|---|---|
| `lookup CAN interface "can0"` | The service does not see the adapter. `ip link show can0` on the computer; if it is there, bring it up: `sudo ip link set can0 up type can bitrate 500000` (your bus's speed). It must also be visible inside the `device-service` container, and it leaves the container when that restarts |
| `write CAN frame: no such device or address` | The interface went away: the adapter was unplugged, or the `device-service` container was restarted and `can0` returned to the computer. After a re-plug the service reopens it by itself; after a restart hand `can0` over to the container again |
| `can0` is gone after the computer restarts | `ip link set` lives until the next restart. Make it permanent with a `systemd-networkd` file for `can0` with its speed |
| `no data received yet for CAN ID …` | Not one frame with this number has come. In the frame monitor see what does come: another ID means another node address, silence means the speed, the wires or the two 120 Ω terminators |
| `no answer on 0x58A within …` | The CANopen node did not answer. Its address is the number minus 0x580: compare it with the switches or the settings of the node |
| `no TPDO … from node … within …` | The node does not send this value by itself. It may not be started (NMT), or this TPDO is switched off in it. Reading over SDO, without `pdo`, always works |
| `SDO abort 0x06020000: the object does not exist`, `0x06090011: the subindex does not exist` | The node answered: it has no such object. Compare the index and the subindex with the maker's EDS file |
| `SDO abort 0x06010002: the object is read-only` | A measured value cannot be written. For a command, find the object of the set value |
| `SDO abort 0x06070010: data type does not match (length)` | The type in the description has another length: for example, `int32` where the node holds `int16` |
| `SDO abort 0x06090030: value range exceeded` | The value is beyond what the node allows. Check the unit and the scale: 25.0 °C is often written as 250 |
| `SDO abort 0x08000022: data cannot be transferred - the device's state` | Right object, wrong moment: the drive is running or is not enabled yet. The maker's manual says in which state it takes the value |

## MQTT and network nodes

| Message | What it means and what to do |
|---|---|
| `MQTT transport: not connected to …` | The broker is not reachable. `make ps` - is `device-mqtt-broker` running; with a broker of your own, its address |
| `no data received yet on …` | The node has not written to this topic yet. The topic in the message is the exact one expected: compare it, letter by letter, with what the node sends |
| `invalid Bool payload`, `invalid Float32 payload` | The topic is right, the content is not: a bare value is expected, such as `23.5` or `true`, without a unit and without JSON around it |
| `MQTT topic … is already bound to device …` | Two devices share one topic. Give one of them another node or another role |

## Commands, processes, settings

| Message | What it means and what to do |
|---|---|
| `forbidden state` | A safety rule stopped the command: for example, two relays that must never be on together. The reason beside it names the rule. This is protection, not a fault |
| `EdgeX rejected the write` | The command reached the gateway, but the device did not take it. The reason beside it is the bus's own error: look for it in the tables above |
| A device does not obey its process | It is probably in MANUAL: a person's hand comes first, and the process waits. Return it to AUTO in **Devices** |
| `… was changed by … - reload and edit again` | Someone saved the same settings while you were editing. Reload, look at their change, then make yours: this way nobody's work is overwritten |
| `invalid config: …` | A value does not fit the package's own limits. The field and the limit are named after the colon |
| `Pending restart` | The process exists, its code is not loaded yet. Packages are read at the start: check that the package's folder is in the project, then `make up-all` |
| `the process acts for no one` | A process that takes commands from outside needs a person in whose name it acts. Fill the field **Acts as** in its settings |
| `… ages faster than the others`, `… loses more than the others` | A battery stores or returns noticeably less than the rest. Compare them in **Wear and use** on the energy scene: look for a warmer place or a weak module, and spare the battery with **Spare the weak** |
| `… of its capacity left - due for replacement` | The battery is worn out by the limit in the settings (70 %). It still works, but holds less: plan its replacement |
| `… too hot, it ages faster` | The battery is above 45 °C. Check its ventilation and what stands beside it |

## No message, but something is wrong

These cases come from our own work on Rasbora.

| Message | What it means and what to do |
|---|---|
| The values change, the board does nothing | The node is still simulated: the commands go to its virtual twin, not to the wire. Switch it to real in **Nodes** |
| Schedules run an hour or two off | The containers live in another time zone. Set `TZ` in `.env`, for example `TZ=Europe/Kyiv`, and run `make up-all` |
| No device has a value, `ECONNREFUSED` in the API's log | An inner port was changed in `.env`. The services meet each other on `EDGEX_…_PORT`: leave those as in `.env.example`. A port for your computer is one with `_HOST_PORT` in its name |
| You changed a device's profile file, nothing changed | The gateway reads the file once, when it registers the device; its log then says `using the existing one`. Update the registered profile in EdgeX (core-metadata) |

## A board of your own

| Message | What it means and what to do |
|---|---|
| An ESP32 restarts when Wi-Fi comes on | The supply sags for a moment (brownout). Give it 5 V from a source of at least 1 A and put a capacitor of 470-1000 µF beside the supply pins |
| The computer does not see a Blue Pill over USB | Many cheap boards carry a wrong resistor on the USB line (PA12). Flash it with an ST-Link instead: that way does not depend on USB |
| `'CAN_HandleTypeDef' was not declared` | CAN is switched off in the STM32 build by default. Add `-D HAL_CAN_MODULE_ENABLED` to `build_flags` in `platformio.ini` |

## The AI assistant

| Message | What it means and what to do |
|---|---|
| `the assistant is off for …` | No language model is connected to it. Service -> Config -> AI: [connections](../ai/connections/) |
| `AI_SECRETS_KEY is not set in .env` | The model's key is stored encrypted, and there is nothing to encrypt it with. Put the output of `openssl rand -hex 32` there and start again. Keep this value: without it the saved keys cannot be read |
| `…: 401` from the model's provider | The provider does not accept the key: it was copied incompletely, or it was revoked. Put a new one into the connection |
| `…: 429` from the model's provider | The provider's own limit, or the balance there has run out. Rasbora has already repeated the request; look at the provider's account page |
| `the connection's daily token limit … is reached`, `your daily AI tokens … are used up` | The limit you or your administrator set. It starts anew tomorrow; it is changed in the connection or in the person's account |
| `outside the limits set for the AI: …` | The AI asked for more than you allowed it. Nothing was changed. If the proposal is sensible, a person can make the change by hand |
| `the proposal has expired - ask for a new one` | A command waits for 15 minutes, a change of settings for a day. Later the situation may be another one: ask again |
| `the readings have changed since the proposal` | The figures the advice was based on are different now. The card shows which ones: decide again |
| `a valid MCP token is required` | An outside agent came without a token or with an old one. Service -> Config -> AI -> MCP access gives a new one |

## Your message is not here?

[Open an issue](https://github.com/anatolii-semochko/rasbora/issues/new/choose) with the message, what you did
before it, and the last lines of `make logs`. Remove passwords and keys first. The answer is added to this page, so the
next person finds it here.
