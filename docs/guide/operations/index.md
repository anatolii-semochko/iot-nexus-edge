---
title: "Operations"
description: "Running Rasbora - requirements, the first start, the settings, the hardware, backups and updates."
order: 9
---

## Requirements

- A Linux machine - a Raspberry Pi class computer is enough for a site;
- Docker with Compose v2 - everything builds and runs in containers.

## The first start

```
make up-all
```

The first run makes `.env` from `.env.example` with random passwords and keys
(`make env` - only that); an `.env` that exists is never changed. With pictures
and up to the first result - [Your first system](../getting-started/first-system/).

This starts the platform (PostgreSQL with TimescaleDB, Redis, RabbitMQ, the
orchestrator, the API, the messaging gateway, the UI) with the EdgeX core and
the device-service. Sign in as `admin` with `ADMIN_DEFAULT_PASSWORD` from
`.env`, and change it at once if the machine is reachable from elsewhere.

## Settings

All settings are in `.env` (see `.env.example` - every value has a comment):
the ports, the passwords, the host's time zone (`TZ`), the limits (upload
sizes, the interface's languages), the AI's encryption key, the host commands.
No setting is hard-coded.

## Hardware

Nodes on the CAN bus need the host's CAN adapter attached to the
device-service; network nodes use the MQTT broker. Until a node is wired, run
it simulated - Nodes -> its row -> simulated.

![Communication -> Buses: each line's state, errors and devices](screen:communication-buses)

## Backups and updates

- Service -> Database -> **System stamps**: save the configuration (devices,
  nodes, processes, users, groups) as a state, download it, apply or upload
  one back - with a compatibility check first.
- Logs: download them, or clear them up to a date.
- An update: pull the new version and `make up-all` again - the migrations run
  at the API's start; the data stays.

![Service -> Database: what the database holds, the stamps and the logs](screen:service-database)

![Clearing the logs: a date, the objects, and how much each one takes](screen:logs-clear)

Something does not work? Each message and what to do about it - [Errors and fixes](../troubleshooting/).
