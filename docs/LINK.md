# The link between two systems

How a system at another site - another Rasbora, or a controller of any make - shows its objects here and is configured from
here, over a connection that comes and goes. Version 1. Types: `apps/api/src/link/types.ts`.

## How it works

- **The remote system always calls.** `POST <this system>/api/link/v1/report` over HTTPS, `Authorization: Bearer <key>`;
  its site opens no port and needs no VPN. The body may be packed (`Content-Encoding: gzip`), 4 MB at most unpacked
  (`LINK_MAX_REPORT_BYTES`).
- **The answer carries the changes waiting for it.** The same change comes with every answer until its result is reported;
  the remote system keeps the ids it has dealt with and only answers a repeated one again - nothing is made twice.
- **Without a connection both sides work on.** Here the last known state stays, marked "No connection", and the changes
  wait; there nothing changes.

## The report

```json
{
  "version": 1,
  "system": { "name": "School" },
  "sentAt": "2026-12-31T12:00:00Z",
  "objects": [{
    "key": "tank-1", "kind": "aquarium", "name": "School Biotope", "place": "Biology room", "detail": "240 L",
    "state": "ok",
    "values": [{ "key": "temp", "label": "Temp", "value": 24.5, "unit": "°C", "decimals": 1, "zone": "ok" }],
    "issues": [{ "code": "no_flow", "type": "error", "text": "No flow", "since": "2026-12-31T11:40:00Z" }],
    "tasks": [{ "id": "co2", "title": { "text": "CO2 cylinder" }, "detail": { "text": "Refill" }, "days": 12, "zone": null, "codes": ["co2_low"] }],
    "forecasts": [{ "id": "no3", "title": { "text": "Nitrate is growing" }, "detail": { "text": "..." }, "days": 14 }],
    "data": null
  }],
  "results": [{ "id": "41", "ok": true }]
}
```

A task's `codes` (optional) - the codes of the issues that say the same: a list of what to do shows one line for both.

`state` and `zone` - `ok` / `warning` / `error`. A text may carry its template for the interface's language (`i18n`).
`data` - the state of the object's processes (`nodes`, `processes` with `config`, `config_stamps`, `metrics`), as a Rasbora
keeps it: with it the object opens in its own dashboard and forms; without it (a controller of another make) its values,
works and problems are shown.

## The answer

```json
{ "changes": [
  { "id": "41", "processId": 7, "operation": "config",
    "payload": { "sections": { "heater": { "onBelow": 25.8, "offAbove": 26.2 } }, "seen": { "heater": null } }, "by": "Anna" },
  { "id": "42", "processId": 7, "operation": "command", "payload": { "action": "filterCleaned", "params": {} }, "by": "Anna" }
] }
```

`seen` - when each section was last changed, as the person saw it: a section changed on site since is not overwritten, the
change is refused with the reason.

## Connecting a Rasbora

Here: a **Remote System** process (Library), its panel makes the key - shown once, only its hash is stored. There, in
`.env`:

| Key | |
|---|---|
| `LINK_URL` | `https://<this system>/api/link/v1/report` |
| `LINK_TOKEN` | the key |
| `LINK_USER` | the account there whose rights the changes use - one of its own for the link; none - view only |
| `LINK_NAME` | the name it reports under (default `PROJECT_NAME`) |
| `LINK_INTERVAL_MS` | 30000; a metered or satellite channel - more. A failed call pauses up to `LINK_MAX_PAUSE_MS` (300000) |

## Rights

Looking and changing here - by the rights on the Remote System process (`processes.view` / `.control` / `.config`). There a
change is checked again: only processes the system reports, the rights of `LINK_USER`, the process kind's schema; it is in
both systems' command logs.

## An object of a new kind

A package registers it in its `api.ts`: `registerLinkKind({ kind, processKind, describe })` - what one of its processes says
as an object. `GET /fleet/<kind>` then gives this system's objects and the remote ones' in one list.
