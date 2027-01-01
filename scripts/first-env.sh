#!/bin/sh
# The settings file of a new installation: .env from .env.example, its secrets random (2026-12-31: a clean
# checkout did not start - SERVICE_API_TOKEN is empty in the example, and the API, the orchestrator and the
# interface-service refuse to run without it). Run by `make env`, before every `make up` / `make up-all`,
# and by new-project.sh.
#
#   first-env.sh [folder]         no .env there - makes it; an .env that exists is never changed
#   first-env.sh --fill [folder]  an .env just copied from the example - fills its secrets
#
# The database's and RabbitMQ's passwords are taken at the volumes' first start, so an existing
# installation's .env must stay as it is.
set -e

FILL=
if [ "$1" = "--fill" ]; then FILL=1; shift; fi
DIR=${1:-$(cd "$(dirname "$0")/.." && pwd)}
ENV_FILE="$DIR/.env"
SECRETS="POSTGRES_PASSWORD RABBITMQ_DEFAULT_PASS JWT_SECRET SERVICE_API_TOKEN ADMIN_DEFAULT_PASSWORD SYSTEM_DEFAULT_PASSWORD SIMULATOR_DEFAULT_PASSWORD AI_SECRETS_KEY"

if [ -f "$ENV_FILE" ] && [ -z "$FILL" ]; then
  if ! grep -q '^SERVICE_API_TOKEN=.' "$ENV_FILE"; then
    echo "$ENV_FILE: SERVICE_API_TOKEN is empty - the services do not start without it. Put a long random string there, e.g. the output of: openssl rand -hex 32" >&2
    exit 1
  fi
  exit 0
fi

[ -f "$ENV_FILE" ] || cp "$DIR/.env.example" "$ENV_FILE"
chmod 600 "$ENV_FILE"

# hex only - safe in the services' connection URLs and in sed
random() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
for KEY in $SECRETS; do
  BYTES=32
  [ "$KEY" = ADMIN_DEFAULT_PASSWORD ] && BYTES=8 # typed by a person at the first sign-in
  sed -i -E "s|^$KEY=(change-me)?\$|$KEY=$(random "$BYTES")|" "$ENV_FILE"
done

# the host's own time zone: the plans and schedules count the day in it
HOST_TZ=$(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null || true)
[ -z "$HOST_TZ" ] || sed -i "s|^TZ=.*|TZ=$HOST_TZ|" "$ENV_FILE"

echo "Settings written to $ENV_FILE (random secrets)."
echo "The first sign-in: admin, the password - ADMIN_DEFAULT_PASSWORD in that file."
