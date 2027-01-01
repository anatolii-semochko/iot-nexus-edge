#!/usr/bin/env bash
# After a start: waits until the interface and the API answer, then says where to open the system and how to sign in.
#   wait-ready.sh [folder]   the folder with .env - this repository, or a target project
set -euo pipefail
cd "${1:-$(dirname "$0")/..}"
WAIT_S=${WAIT_S:-180}

setting() { grep -m1 "^$1=" .env | cut -d= -f2-; }
UI="http://localhost:$(setting UI_PORT)"
API="http://localhost:$(setting API_PORT)"
answers() { if command -v curl >/dev/null; then curl -fsS -m 3 -o /dev/null "$1" 2>/dev/null; else wget -q -T 3 -O /dev/null "$1" 2>/dev/null; fi; }

echo "Waiting for the services..."
until answers "$API/health" && answers "$UI/"; do
  if [ "$SECONDS" -ge "$WAIT_S" ]; then
    echo "Not ready after $WAIT_S seconds. See what is wrong: make ps, make logs" >&2
    echo "What the messages mean: https://rasbora.org/docs/troubleshooting/" >&2
    exit 1
  fi
  sleep 2
done
echo
echo "Rasbora is ready: $UI"
echo "Sign in: admin; the first password - ADMIN_DEFAULT_PASSWORD in .env"
echo "First steps: https://rasbora.org/docs/getting-started/first-system/"
