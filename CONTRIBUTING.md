# Contributing to Rasbora

Thank you for looking in. A bug report from a real installation helps as much as code does.

## Ways to help

- **Tell what broke** - [an issue](https://github.com/anatolii-semochko/rasbora/issues/new/choose): what you did, what you
  saw, the log. Found a security problem - see [SECURITY.md](SECURITY.md), not an issue.
- **Ask or propose** - an issue as well. Before a large change write first: agreeing on the approach takes less time than
  rewriting a pull request.
- **Take a first task** - [below](#first-tasks).
- **Write a package** - a device, a node or a process of your own. It lives in your project and needs no change here;
  one that others can use is welcome in the Library ([extending](https://rasbora.org/docs/extending/)).
- **Fix a text** - the guide is in `docs/guide/` in four languages. A sentence that reads like a translation is a bug.

## Start it

Docker with Compose v2, `git` and `make`:

```
git clone https://github.com/anatolii-semochko/rasbora.git
cd rasbora
make up-all
```

The command prints the address and the sign-in. No hardware is needed: any node and device can be simulated. Step by step
with pictures - [your first system](https://rasbora.org/docs/getting-started/first-system/).

The checks need Node.js 22 (with corepack) and, for the device-service and the interface-service, Go:

```
corepack enable && pnpm install
pnpm run lint && pnpm run typecheck && pnpm run test
cd apps/device-service && go vet ./... && go test ./...
```

## Where things are

| You change | Look in |
|---|---|
| a bus or a protocol | `apps/device-service/internal/transport/` (Go) - the `PhysicalTransport` interface |
| a device, a node, a process | `devices/standalone/`, `devices/nodes/`, `devices/processes/` - one folder is one package |
| the API, the roles, the AI | `apps/api/src/` |
| the processes' tick, the alarms | `apps/orchestrator/src/` |
| the interface | `apps/ui/src/`; a package's own screens - in the package's `ui/` |

`AGENTS.md` explains every mechanism and why it is so; the dated decisions are in `docs/DEVELOPMENT_LOG.md`.

## First tasks

Small, each with a clear end. Write an issue that you are taking one, so that two people do not do the same.

1. **Tests for the topic matching** - `apps/messaging-gateway/src/topicMatch.ts` decides which client gets which message
   and has no tests. Done: `*`, `#` at the start, in the middle and at the end, an empty pattern. *TypeScript, small.*
2. **The passive buzzer's EdgeX profile** - `devices/standalone/speaker/passive-buzzer/` has no
   `edgex-device-profile.yaml`; its neighbour `active-buzzer` does. Done: the profile in the package and in
   `apps/device-service/res/profiles/`, the buzzer sounds on a simulated node. *YAML, small.*
3. **The first start on macOS** - `scripts/first-env.sh` uses GNU `sed -i`, which macOS does not have. Done: `make up-all`
   works from a clean clone on a Mac, and still does on Linux. *Shell, small.*
4. **The guide in your language** - read one page of `docs/guide/{uk,de,es}/` as a native speaker and rewrite what sounds
   translated. Done: one page. *Text, small.*
5. **An air quality sensor** - CO2 and VOC in a room are not in the Library yet. Done: packages under
   `devices/standalone/sensor/` after the pattern of `humidity`, simulated and shown on the Dashboard. *TypeScript and
   YAML, medium.*
6. **Noted days in the learning** - the Energy Ledger learns its corrections from every day
   (`devices/processes/energy-ledger/learning.ts`), a holiday or a repair included. Done: days with such a note are left
   out, with a test. *TypeScript, medium.*
7. **Shared message shapes** - the API and the orchestrator describe the same messages twice (`packages/README.md`). Done:
   `packages/contracts` with the first shape used by both. *TypeScript, medium.*

## How a change gets in

1. A branch from `main`, one subject per pull request.
2. CI runs lint, types, tests and builds; it must be green.
3. Code and comments in English. No keys, addresses or limits in the code - they belong in `.env` and the configuration.
4. A changed behaviour comes with its test, its place in the guide and a line in `CHANGELOG.md`.
5. A database migration that has been released is never edited - add the next one.
6. Say what you checked and how: on a simulation or on real equipment. For anything that switches equipment this is the
   first question of the review.

Code written with an AI assistant is fine; you answer for it as for your own.

Contributions are accepted under the project's [Apache 2.0 license](LICENSE).
