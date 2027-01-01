---
title: "Your first system"
description: "Step by step from an empty computer to a working page with live weather - no hardware, no code."
order: 1
---

At the end of this page you have Rasbora running on your own computer and a
Dashboard that shows the weather of your town, now and for the next days. You
need no sensor and write no code.

![The result: the weather scene on your own Dashboard](screen:first-result)

## 1. What you need

- A computer with Linux - a laptop, a server or a Raspberry Pi class machine;
- Docker with Compose v2, `git` and `make`;
- the internet - for the images and the forecast. The running platform takes
  a little over 1 GB of memory.

Check that Docker answers: `docker compose version` prints a version.

## 2. Start it

```
git clone https://github.com/anatolii-semochko/rasbora.git
cd rasbora
make up-all
```

The first time it downloads and builds everything, which takes several
minutes; later starts take seconds. The first start also makes the settings
file `.env` with random passwords and keys - yours, not the example's.

When everything answers, the command says so:

```
Waiting for the services...

Rasbora is ready: http://localhost:8080
Sign in: admin; the first password - ADMIN_DEFAULT_PASSWORD in .env
```

## 3. Sign in

Open `http://localhost:8080` in the browser. The username is `admin`; the
password was made for you, read it with:

```
grep ADMIN_DEFAULT_PASSWORD .env
```

![The sign-in page](screen:login)

The Dashboard is still empty - the next steps fill it.

![A new installation: nothing on the Dashboard yet](screen:first-dashboard)

## 4. Add a process

A process is the part that does the work. The one for the weather is already
in the Library:

1. **Library** in the menu -> **Processes**, type `weather` in the search.
2. In the row **Weather Control** press **Add process**.
3. Choose the group **System**, leave the rest as it is, press **Create**.

![The form, ready to create](screen:first-process)

## 5. Tell it where you are

1. **Processes** in the menu -> the row **Weather Control** -> the gear button.
2. The tab **Configuration** -> **Forecast**: the latitude, the longitude and
   the name of your place. Any map shows the coordinates of a point.
3. **Save**. The server fetches the forecast within a few seconds.

![The settings with the place filled in](screen:first-settings)

## 6. Put it on the Dashboard

1. **Service** in the menu -> **Config** -> **Dashboard** -> **+ Component**.
2. **Title** - Weather; **Shows** - Weather - Weather Control.
3. **Add**.

![The new card](screen:first-card)

Open the **Dashboard**: the weather is there, as in the first picture. It is
the same scene the public demo shows, and the energy and the heating modules
plan with the same forecast.

## If something does not work

| What you see | What to do |
|---|---|
| `Port 8080 is taken by another program` at the start | The message names the setting. Put another number there in `.env` - for example `UI_PORT=8090` - and run `make up-all` again; the page's address changes with it |
| `Not ready after 180 seconds` | `make ps` shows which service is not running, `make logs` - why |
| `permission denied` with `docker.sock` | Your user may not use Docker yet: `sudo usermod -aG docker $USER`, then sign out and in again |
| `docker: 'compose' is not a docker command` | The Compose v2 plugin is missing: [how to install it](https://docs.docker.com/compose/install/) |
| `no space left on device` | The disk is full; `docker system df` shows what Docker holds |
| The page opens, the sign-in says 502 | The API is still starting - wait a few seconds. If it stays, `make logs` names the reason |
| Dashes in place of the weather | The coordinates are missing or the server has no internet; **Refresh** on the scene asks again |

Something does not work? Each message and what to do about it - [Errors and fixes](../../troubleshooting/).

Something else? [Open an issue](https://github.com/anatolii-semochko/rasbora/issues/new/choose) with the last lines the
command printed and the output of `make ps`. A first start that fails is a bug.

`make down-all` stops everything; the data stays for the next `make up-all`.

## Where to go next

- [Your equipment](../your-equipment/) - the same steps for a real machine:
  a node, its devices, a process, first on the simulation.
- [Adding a device](../../adding-devices/) - a sensor on Modbus, CAN or MQTT.
- [Extending](../../extending/) - your own project with your own packages.
- A question, a bug, an idea - the
  [issues on GitHub](https://github.com/anatolii-semochko/rasbora/issues).
