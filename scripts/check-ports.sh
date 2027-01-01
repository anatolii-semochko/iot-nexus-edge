#!/usr/bin/env bash
# Before a start: is a host port this stack publishes taken by another program? Docker says so only after the whole
# build ("address already in use"), so `make up` / `make up-all` ask first and stop with the setting to change.
# The stack's own running containers do not count.
#
#   check-ports.sh <docker compose arguments>   e.g. check-ports.sh -f docker-compose.yml -f docker-compose.edgex.yml
set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG=$(docker compose "$@" config)
PROJECT=$(sed -n 's/^name: //p' <<<"$CONFIG" | head -1)
PORTS=$(sed -nE 's/^ *published: "?([0-9]+)"?$/\1/p' <<<"$CONFIG" | sort -un)
OWN=$(docker ps --filter "label=com.docker.compose.project=$PROJECT" --format '{{.Ports}}')

taken=0
for port in $PORTS; do
  grep -q ":$port->" <<<"$OWN" && continue
  # something answers on this machine's port
  timeout 1 bash -c "exec 3<>/dev/tcp/127.0.0.1/$port" 2>/dev/null || continue
  taken=1
  setting=$(grep -E "^[A-Z_]*PORT=$port\$" .env | grep -E "^(API|UI|ORCHESTRATOR|MESSAGING_GATEWAY)_PORT=|_HOST_PORT=" | head -1 | cut -d= -f1 || true)
  if [ -n "$setting" ]; then fix="Set another $setting in .env."; else fix="It is set in docker-compose.edgex.yml."; fi
  echo "Port $port is taken by another program on this computer. $fix" >&2
done
if [ "$taken" = 1 ]; then
  echo "Nothing was started. Change the ports above and run the command again." >&2
  exit 1
fi
