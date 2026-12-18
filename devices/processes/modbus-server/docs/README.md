# Modbus TCP Server (process kind)

CORE Library process kind (iot AGENTS_TO_DO.md 2026-12-18, the Modbus plan's stage 2): **Nexus Edge as a Modbus
device** for someone else's SCADA, PLC or BMS. The process holds the **export map**; the `interface-service`
(apps/interface-service, Go) serves it over Modbus TCP. One process - one unit id on the service's port.

## The export map (the config)

- `unitId` - 1-247 (default 1). Two processes on one unit id: the older keeps it, the other gets a warning.
- `writes` - the master switch for writes from outside (default off - monitoring first).
- `tags` - each: `name`, `deviceId`, `table` (holding - default / input / coil / discrete), `register` (the
  0-based protocol address), `rawType` (int16 / uint16 / int32 / uint32 / float32 - default), `wordOrder` (big -
  default / little), `scale` (raw = value / scale), `write` (a client may write it - holding and coil only),
  `description`. Overlapping tags - the later one is left out with a warning.

## How a client sees it

- A read takes whole tags: an address of no tag, or a range cutting a 32-bit tag in two - exception 02.
- A tag whose device has no value now - exception 04 (never a made-up 0).
- A write: writes off or a read-only tag - 01; the device's command refused by the rights of the person the
  process acts for - 01; by the device's validation or an interlock - 03; the API down - 04.
- Another unit id - 0B (gateway target failed to respond).

## A write is a person's command

The service sends `PUT /devices/:id` with `X-Acting-Process: <this process>` - the person set in the process's
**Acts as** (Processes -> settings -> System): their rights, the command log ("<their roles>, via <the process>"),
the forbidden states and interlocks, the device put in MANUAL like any person's command. No person set - every
write is refused (01).

## The process's panel

Metrics from the service every `INTERFACE_REPORT_MS`: serving, unit id, tags, writes enabled, tags without a value,
requests, writes done, refused, errors, the last client, request, write and error. Warnings: the map's problems,
the tags without a value.
